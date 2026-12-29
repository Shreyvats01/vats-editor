//! Lines of text: how HTML treats spaces, and how marks nest as tags.

use std::rc::Rc;

use crate::document::{Mark, Node};

/// Stands for a space that counts even where HTML would ignore it. Not a character that text may hold.
pub const HARD_SPACE: char = '\u{fdd0}';
const NBSP: char = '\u{a0}';

#[derive(Clone, Debug, PartialEq)]
enum Piece {
    Char(char),
    Break,
    /// An equation, for example.
    Node(Node),
}

/// A line of text as single characters, each with its marks.
#[derive(Clone, Debug, Default)]
pub struct Line(Vec<(Piece, Rc<Vec<Mark>>)>);

impl Line {
    pub fn of(content: &[Node]) -> Self {
        let mut line = Self::default();
        content.iter().for_each(|node| line.push(node.clone()));
        line
    }

    pub fn push(&mut self, node: Node) {
        let marks = Rc::new(node.marks.clone());
        match node.text {
            Some(text) => self.push_text(&text, &marks),
            None if node.is("hardBreak") => self.0.push((Piece::Break, marks)),
            None => self.0.push((Piece::Node(node), marks)),
        }
    }

    pub fn push_text(&mut self, text: &str, marks: &Rc<Vec<Mark>>) {
        self.0
            .extend(text.chars().map(|char| (Piece::Char(char), Rc::clone(marks))));
    }

    /// Whether there is nothing to see in it. Such a line can still stand for an empty paragraph.
    pub fn is_blank(&self) -> bool {
        self.0.iter().all(|(piece, _)| match piece {
            Piece::Char(char) => is_soft(*char) || *char == NBSP || *char == HARD_SPACE,
            Piece::Break => true,
            Piece::Node(_) => false,
        })
    }

    /// Whether a browser would give it any height.
    pub fn takes_space(&self) -> bool {
        self.0
            .iter()
            .any(|(piece, _)| *piece != Piece::Char(' ') && !matches!(piece, Piece::Char(char) if is_soft(*char)))
    }

    /// Reads the spaces the way a browser shows them.
    pub fn collapsed(self) -> Self {
        let mut out: Vec<(Piece, Rc<Vec<Mark>>)> = Vec::with_capacity(self.0.len());
        let at_soft = |out: &[(Piece, _)]| matches!(out.last(), Some((Piece::Char(' '), _)));
        for (piece, marks) in self.0 {
            match piece {
                Piece::Char(char) if is_soft(char) => {
                    if !out.is_empty() && !at_soft(&out) && !matches!(out.last(), Some((Piece::Break, _))) {
                        out.push((Piece::Char(' '), marks));
                    }
                }
                Piece::Break => {
                    if at_soft(&out) {
                        out.pop();
                    }
                    out.push((piece, marks));
                }
                _ => out.push((piece, marks)),
            }
        }
        if at_soft(&out) {
            out.pop();
        }
        // The last line break of a block only gives that line its height.
        if matches!(out.last(), Some((Piece::Break, _))) {
            out.pop();
        }
        Self(out).with_plain_spaces()
    }

    /// Several spaces, or those at the end of a line, can only be written with ones that do not break.
    /// Here they turn back into ordinary ones.
    pub fn with_plain_spaces(mut self) -> Self {
        let is_space = |piece: &Piece| matches!(piece, Piece::Char(char) if is_soft(*char) || *char == NBSP || *char == HARD_SPACE);
        let mut start = 0;
        while start < self.0.len() {
            let length = self.0[start..].iter().take_while(|(piece, _)| is_space(piece)).count();
            let end = start + length;
            let at_edge = start == 0
                || end == self.0.len()
                || matches!(self.0[start - 1].0, Piece::Break)
                || matches!(self.0[end].0, Piece::Break);
            for (piece, _) in &mut self.0[start..end] {
                if length > 1 || at_edge || *piece != Piece::Char(NBSP) {
                    *piece = Piece::Char(' ');
                }
            }
            start = end + 1;
        }
        self
    }

    /// The other way around: spaces that HTML would drop become ones that do not break. `skip_code`
    /// leaves out code, in which Markdown keeps spaces.
    pub fn protected(self, skip_code: bool) -> Self {
        let mut line = self.with_plain_spaces();
        let is_space = |(piece, marks): &(Piece, Rc<Vec<Mark>>)| {
            *piece == Piece::Char(' ') && !(skip_code && marks.iter().any(|mark| mark.kind == "code"))
        };
        let mut start = 0;
        while start < line.0.len() {
            let length = line.0[start..].iter().take_while(|item| is_space(item)).count();
            let end = start + length;
            let at_start = start == 0 || matches!(line.0[start - 1].0, Piece::Break);
            let at_end = end == line.0.len() || matches!(line.0[end].0, Piece::Break);
            // One ordinary space between words lets the line wrap there.
            let ordinary = usize::from(!at_start && !at_end);
            for (piece, _) in line.0[start..end].iter_mut().take(length.saturating_sub(ordinary)) {
                *piece = Piece::Char(NBSP);
            }
            start = end + 1;
        }
        line
    }

    /// Takes these marks off the spaces at their ends, where nobody sees them but Markdown trips over them.
    pub fn trim_marks(mut self, kinds: &[&str]) -> Self {
        for kind in kinds {
            let marked = |item: &(Piece, Rc<Vec<Mark>>)| item.1.iter().any(|mark| mark.kind == *kind);
            let blank = |item: &(Piece, _)| matches!(item.0, Piece::Break | Piece::Char(' ' | NBSP));
            let mut start = 0;
            while start < self.0.len() {
                let length = self.0[start..].iter().take_while(|item| marked(item)).count();
                let run = &mut self.0[start..start + length];
                let before = run.iter().take_while(|item| blank(item)).count();
                let after = run[before..].iter().rev().take_while(|item| blank(item)).count();
                let inner = before..length - after;
                for (index, (_, marks)) in run.iter_mut().enumerate() {
                    if !inner.contains(&index) {
                        *marks = Rc::new(marks.iter().filter(|mark| mark.kind != *kind).cloned().collect());
                    }
                }
                start += length + 1;
            }
        }
        self
    }

    /// Line breaks cannot be code. Markdown would show their sign.
    pub fn without_code_breaks(mut self) -> Self {
        for (piece, marks) in &mut self.0 {
            if *piece == Piece::Break && marks.iter().any(|mark| mark.kind == "code") {
                *marks = Rc::new(marks.iter().filter(|mark| mark.kind != "code").cloned().collect());
            }
        }
        self
    }

    /// Puts characters with the same marks together again.
    pub fn into_nodes(self) -> Vec<Node> {
        let mut nodes: Vec<Node> = Vec::new();
        let mut open: Option<Rc<Vec<Mark>>> = None;
        for (piece, marks) in self.0 {
            let char = match piece {
                Piece::Char(char) => char,
                Piece::Break | Piece::Node(_) => {
                    let mut node = match piece {
                        Piece::Node(node) => node,
                        _ => Node::new("hardBreak", vec![]),
                    };
                    node.marks = marks.to_vec();
                    nodes.push(node);
                    open = None;
                    continue;
                }
            };
            let continues = open
                .as_ref()
                .is_some_and(|open| Rc::ptr_eq(open, &marks) || *open == marks);
            match nodes.last_mut().and_then(|node| node.text.as_mut()) {
                Some(text) if continues => text.push(char),
                _ => nodes.push(Node::text(char, marks.to_vec())),
            }
            open = Some(marks);
        }
        nodes
    }
}

fn is_soft(char: char) -> bool {
    matches!(char, ' ' | '\t' | '\n' | '\r' | '\u{c}')
}

pub enum Event<'a> {
    Open(&'a Mark),
    Close(&'a Mark),
    Node(&'a Node),
}

/// Goes through a line with its marks as properly nested tags. Marks that last longer go around shorter
/// ones, and links and code keep their place on the outside and inside.
pub fn nest<'a>(content: &'a [Node], mut emit: impl FnMut(Event<'a>)) {
    let mut open: Vec<&Mark> = Vec::new();
    for (index, node) in content.iter().enumerate() {
        let keep = open.iter().take_while(|mark| node.marks.contains(mark)).count();
        for mark in open.drain(keep..).rev() {
            emit(Event::Close(mark));
        }
        let mut new: Vec<&Mark> = node.marks.iter().filter(|mark| !open.contains(mark)).collect();
        let length = |mark: &Mark| {
            content[index..]
                .iter()
                .take_while(|node| node.marks.contains(mark))
                .count()
        };
        let layer = |mark: &Mark| match mark.kind.as_str() {
            "link" => 0,
            "code" => 2,
            _ => 1,
        };
        new.sort_by_key(|mark| (layer(mark), std::cmp::Reverse(length(mark)), mark.rank()));
        for mark in new {
            emit(Event::Open(mark));
            open.push(mark);
        }
        emit(Event::Node(node));
    }
    for mark in open.drain(..).rev() {
        emit(Event::Close(mark));
    }
}
