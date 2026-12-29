//! Reads HTML from files and from the clipboard. The result only holds blocks, marks and addresses that
//! are known to be safe, so there is nothing left to sanitise.

use std::rc::Rc;

use markup5ever_rcdom::{Handle, NodeData};
use serde_json::Value;

use crate::document::{
    MAX_DEPTH, Mark, Node, add_mark, as_item, safe_align, safe_caption, safe_color, safe_image, safe_url, some_block,
};
use crate::inline::{HARD_SPACE, Line};
use crate::parser::parse;

/// How deep elements may be nested before only their text is read.
const MAX_LEVEL: usize = 200;
/// Paragraphs of Word that belong to a list, until the whole list is known.
const WORD_ITEM: &str = "#item";

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Source {
    Html,
    /// HTML made from Markdown, in which every space and paragraph has a meaning.
    Markdown,
}

pub fn read(html: &str, source: Source) -> Node {
    let dom = parse(html);
    let mut reader = Reader {
        source,
        notion: html.contains("<!-- notionvc"),
        level: 0,
        depth: 0,
        kind: Kind::Paragraph,
        spaces: Spaces::Collapse,
        checkbox: None,
        marker: None,
        language: None,
    };
    let mut out = Blocks::default();
    reader.children(&dom.document, &Rc::default(), &mut out);
    Node::new("doc", some_block(out.finish()))
}

/// The type that lines of text get here.
#[derive(Clone, Copy)]
enum Kind {
    Paragraph,
    Heading(u64),
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Spaces {
    Collapse,
    Keep,
}

#[derive(Default)]
struct Blocks {
    done: Vec<Node>,
    line: Line,
    /// Whether the line is in an element of its own, so that it counts even when it is empty.
    own_line: bool,
}

impl Blocks {
    fn flush(&mut self, kind: Kind) {
        let line = std::mem::take(&mut self.line);
        let own_line = std::mem::take(&mut self.own_line);
        if line.is_blank() && !(own_line && line.takes_space()) {
            return;
        }
        let mut content = line.collapsed().into_nodes();
        let is_blank = |node: &Node| node.text.as_ref().is_some_and(|text| text.trim_matches(' ').is_empty());
        if content.iter().all(is_blank) {
            content.clear();
        }
        self.done.push(text_block(kind, content));
    }

    fn push(&mut self, kind: Kind, node: Node) {
        self.flush(kind);
        self.done.push(node);
    }

    fn finish(mut self) -> Vec<Node> {
        self.flush(Kind::Paragraph);
        let mut blocks = Vec::new();
        let mut done = self.done.into_iter().peekable();
        while let Some(block) = done.next() {
            if !block.is(WORD_ITEM) {
                blocks.push(block);
                continue;
            }
            let mut items = vec![block];
            while let Some(item) = done.next_if(|next| next.is(WORD_ITEM)) {
                items.push(item);
            }
            blocks.extend(word_lists(items));
        }
        blocks
    }
}

fn text_block(kind: Kind, content: Vec<Node>) -> Node {
    match kind {
        Kind::Paragraph => Node::new("paragraph", content),
        Kind::Heading(level) => Node::new("heading", content).with("level", level),
    }
}

struct Reader {
    source: Source,
    /// Notion copies its tasks as bullets with `[ ]` in front.
    notion: bool,
    level: usize,
    /// How many lists and quotes this is in.
    depth: usize,
    kind: Kind,
    spaces: Spaces,
    /// The state of the checkbox of the current list item.
    checkbox: Option<bool>,
    /// The bullet or number that Word writes in front of the current paragraph.
    marker: Option<String>,
    /// The language of code further down, where a parent names it.
    language: Option<String>,
}

type Marks = Rc<Vec<Mark>>;

impl Reader {
    fn children(&mut self, parent: &Handle, marks: &Marks, out: &mut Blocks) {
        if self.level >= MAX_LEVEL {
            self.push_text(&text_of(parent), marks, out);
            return;
        }
        self.level += 1;
        for child in parent.children.borrow().iter() {
            self.node(child, marks, out);
        }
        self.level -= 1;
    }

    fn node(&mut self, node: &Handle, marks: &Marks, out: &mut Blocks) {
        match &node.data {
            NodeData::Text { contents } => self.push_text(&contents.borrow(), marks, out),
            NodeData::Element { .. } => {
                let element = Element::of(node);
                if !element.is_hidden() {
                    self.element(&element, marks, out);
                }
            }
            _ => {}
        }
    }

    fn push_text(&self, text: &str, marks: &Marks, out: &mut Blocks) {
        let in_code = marks.iter().any(|mark| mark.kind == "code");
        let keep = self.spaces == Spaces::Keep || (in_code && self.source == Source::Markdown);
        for (index, line) in text.split('\n').enumerate() {
            if index > 0 {
                if keep && !in_code {
                    out.line.push(line_break(marks));
                } else {
                    out.line.push_text(" ", marks);
                }
            }
            let line = line.replace([HARD_SPACE, '\u{feff}', '\r'], "");
            if keep {
                out.line
                    .push_text(&line.replace([' ', '\t'], &HARD_SPACE.to_string()), marks);
            } else {
                out.line.push_text(&line, marks);
            }
        }
    }

    fn element(&mut self, element: &Element, marks: &Marks, out: &mut Blocks) {
        let spaces = self.spaces;
        match element.style("white-space") {
            Some("pre" | "pre-wrap" | "break-spaces") => self.spaces = Spaces::Keep,
            Some("normal" | "nowrap") => self.spaces = Spaces::Collapse,
            _ => {}
        }
        self.element_in(element, marks, out);
        self.spaces = spaces;
    }

    fn element_in(&mut self, element: &Element, marks: &Marks, out: &mut Blocks) {
        let node = element.node;
        match element.name.as_str() {
            "script" | "style" | "head" | "title" | "meta" | "link" | "template" | "noscript" | "object" | "embed"
            | "applet" | "svg" | "canvas" | "audio" | "video" | "select" | "textarea" | "button" | "map" | "base"
            | "colgroup" | "rp" | "rt" => {}
            "br" if element.has_class("Apple-interchange-newline") => {}
            "br" => out.line.push(line_break(marks)),
            "hr" => out.push(self.kind, Node::new("horizontalRule", vec![])),
            "img" => self.image(element, marks, out),
            "iframe" => {
                if let Some(video) = youtube(element) {
                    out.push(self.kind, video);
                }
            }
            "input" => {
                let first = out.done.is_empty() && out.line.is_blank();
                if element.attr("type").as_deref() == Some("checkbox") && first && self.checkbox.is_none() {
                    self.checkbox = Some(element.attr("checked").is_some());
                }
            }
            "h1" | "h2" | "h3" | "h4" | "h5" | "h6" => {
                let level = element.name[1..].parse().unwrap_or(1);
                self.heading(level, node, marks, out);
            }
            "p" => self.paragraph(element, marks, out),
            "pre" => {
                let block = self.code(element);
                out.push(self.kind, block);
            }
            "blockquote" => self.quote(node, marks, out),
            "ul" | "menu" | "dir" => self.list(element, "bulletList", marks, out),
            "ol" => self.list(element, "orderedList", marks, out),
            "li" => {
                // Without a list around it.
                out.flush(self.kind);
                let (checked, content) = self.item(element, marks);
                out.done.extend(lists(vec![(checked, content)], "bulletList"));
            }
            "table" => self.table(node, marks, out),
            "figure" => self.figure(element, marks, out),
            "math" => out.line.push(math(&latex_of(node).unwrap_or_else(|| text_of(node)))),
            "o:p" => {
                // Word fills empty paragraphs with this.
                if !text_of(node).trim_matches([' ', '\u{a0}', '\n']).is_empty() {
                    self.children(node, marks, out);
                }
            }
            "div" if element.attr("data-youtube-video").is_some() && element.attr("data-src").is_some() => {
                if let Some(video) = youtube(element) {
                    out.push(self.kind, video);
                }
            }
            "div" if element.attr("data-twitter").is_some() => {
                let src = element.attr("data-src").or_else(|| element.attr("src"));
                if let Some(src) = src.as_deref().and_then(safe_url) {
                    out.push(self.kind, Node::new("twitter", vec![]).with("src", src));
                }
            }
            // Visual Studio Code and others copy code like this.
            "div" if element.style("white-space") == Some("pre") && element.is_monospaced() => {
                let block = self.code(element);
                out.push(self.kind, block);
            }
            "address" | "article" | "aside" | "body" | "caption" | "center" | "dd" | "details" | "dialog" | "div"
            | "dl" | "dt" | "fieldset" | "figcaption" | "footer" | "form" | "header" | "hgroup" | "html" | "legend"
            | "main" | "nav" | "optgroup" | "option" | "search" | "section" | "summary" | "tbody" | "td" | "tfoot"
            | "th" | "thead" | "tr" => self.container(element, marks, out),
            _ => self.inline(element, marks, out),
        }
    }

    fn inline(&mut self, element: &Element, marks: &Marks, out: &mut Blocks) {
        let node = element.node;
        if element.style("mso-list") == Some("ignore") {
            self.marker = Some(text_of(node));
            return;
        }
        let is_math = element.attr("data-type").as_deref() == Some("math");
        if is_math || element.has_class("math") || element.has_class("katex") {
            let latex = element.attr("data-latex").or_else(|| latex_of(node));
            out.line.push(math(&latex.unwrap_or_else(|| text_of(node))));
            return;
        }
        self.children(node, &element.marks(marks), out);
    }

    fn container(&mut self, element: &Element, marks: &Marks, out: &mut Blocks) {
        let language = self.language.clone();
        // GitHub names the language on an element around the code.
        let classes = element.attr("class").unwrap_or_default();
        if let Some(name) = classes
            .split_whitespace()
            .find_map(|class| class.strip_prefix("highlight-source-").filter(|name| !name.is_empty()))
        {
            self.language = Some(name.to_owned());
        }
        out.flush(self.kind);
        out.own_line = true;
        self.children(element.node, &element.marks(marks), out);
        out.flush(self.kind);
        self.language = language;
    }

    fn heading(&mut self, level: u64, node: &Handle, marks: &Marks, out: &mut Blocks) {
        out.flush(self.kind);
        let before = out.done.len();
        let kind = std::mem::replace(&mut self.kind, Kind::Heading(level));
        out.own_line = true;
        self.children(node, marks, out);
        out.flush(self.kind);
        if out.done.len() == before {
            out.done.push(text_block(self.kind, vec![]));
        }
        self.kind = kind;
    }

    fn paragraph(&mut self, element: &Element, marks: &Marks, out: &mut Blocks) {
        let class = element.attr("class").unwrap_or_default();
        if class.contains("MsoTitle") {
            return self.heading(1, element.node, marks, out);
        }
        let Some(list) = element.style("mso-list").filter(|list| list.contains("level")) else {
            return self.container(element, marks, out);
        };
        let level = list.split("level").nth(1).unwrap_or_default();
        let digits: String = level.chars().take_while(char::is_ascii_digit).collect();
        out.flush(self.kind);
        self.marker = None;
        let mut inner = Blocks::default();
        self.children(element.node, &element.marks(marks), &mut inner);
        let marker = self.marker.take().unwrap_or_default();
        let marker = marker.trim_matches([' ', '\u{a0}', '\n', '(']);
        let ordered = marker.ends_with(['.', ')']) && marker.starts_with(|char: char| char.is_ascii_alphanumeric());
        let number: String = marker.chars().take_while(char::is_ascii_digit).collect();
        let item = Node::new(WORD_ITEM, as_item(inner.finish()))
            .with("level", digits.parse().unwrap_or(1u64).clamp(1, 9))
            .with("ordered", ordered)
            .with("start", number.parse::<u32>().ok());
        out.done.push(item);
    }

    fn code(&mut self, element: &Element) -> Node {
        let mut text = String::new();
        code_text(element.node, &mut text, 0);
        // The line break in front of </pre> belongs to the tag.
        if text.ends_with('\n') {
            text.pop();
        }
        let inner = element.node.children.borrow().iter().find_map(|child| {
            let child = Element::of(child);
            (child.name == "code").then(|| child.language()).flatten()
        });
        let language = element.language().or(inner).or_else(|| self.language.clone());
        let content = if text.is_empty() {
            vec![]
        } else {
            vec![Node::text(text, vec![])]
        };
        Node::new("codeBlock", content)
            .with("language", language)
            .with("theme", element.attr("data-theme").filter(|theme| !theme.is_empty()))
            .with("showLineNumbers", element.attr("data-line-numbers").map(|_| true))
    }

    /// Reads a part whose blocks belong together, such as a quote or a table cell.
    fn part(&mut self, read: impl FnOnce(&mut Self, &mut Blocks)) -> Vec<Node> {
        let kind = std::mem::replace(&mut self.kind, Kind::Paragraph);
        let mut inner = Blocks {
            own_line: true,
            ..Blocks::default()
        };
        read(self, &mut inner);
        self.kind = kind;
        inner.finish()
    }

    fn quote(&mut self, node: &Handle, marks: &Marks, out: &mut Blocks) {
        out.flush(self.kind);
        self.depth += 1;
        let content = self.part(|reader, inner| reader.children(node, marks, inner));
        self.depth -= 1;
        if self.depth >= MAX_DEPTH {
            out.done.extend(content);
        } else if !content.is_empty() {
            out.done.push(Node::new("blockquote", content));
        }
    }

    fn list(&mut self, element: &Element, kind: &str, marks: &Marks, out: &mut Blocks) {
        out.flush(self.kind);
        let given = element.attr("data-tight");
        let mut tight = given.as_deref() != Some("false");
        let mut items: Vec<(Option<bool>, Vec<Node>)> = Vec::new();
        self.depth += 1;
        for child in element.node.children.borrow().iter() {
            let child_element = Element::of(child);
            match child_element.name.as_str() {
                "li" => {
                    if let Some(level) = child_element.attr("data-aria-level") {
                        // Word on the web puts every item in a list of its own, and its level in here.
                        let (_, content) = self.item(&child_element, marks);
                        let item = Node::new(WORD_ITEM, content)
                            .with("level", level.parse().unwrap_or(1u64).clamp(1, 9))
                            .with("ordered", kind == "orderedList")
                            .with(
                                "start",
                                element.attr("start").and_then(|start| start.parse::<u32>().ok()),
                            );
                        out.done.push(item);
                        continue;
                    }
                    if self.source == Source::Markdown && given.is_none() {
                        let children = child.children.borrow();
                        tight &= !children.iter().any(|child| Element::of(child).name == "p");
                    }
                    items.push(self.item(&child_element, marks));
                }
                // Google Docs, among others, puts nested lists next to their item instead of in it.
                "ul" | "ol" => {
                    let nested = self.part(|reader, inner| reader.node(child, marks, inner));
                    match items.last_mut() {
                        Some((_, content)) => content.extend(nested),
                        None => items.push((None, as_item(nested))),
                    }
                }
                _ => {
                    let content = self.part(|reader, inner| reader.node(child, marks, inner));
                    if !content.is_empty() {
                        items.push((None, as_item(content)));
                    }
                }
            }
        }
        self.depth -= 1;
        if self.depth >= MAX_DEPTH {
            out.done.extend(items.into_iter().flat_map(|(_, content)| content));
            return;
        }
        let mut found = lists(items, kind);
        if let Some(first) = found.first_mut().filter(|first| first.is("orderedList")) {
            let start = element.attr("start").and_then(|start| start.parse::<i64>().ok());
            let style = element
                .attr("type")
                .filter(|style| ["a", "A", "i", "I"].contains(&style.as_str()));
            let start = start.filter(|start| *start != 1);
            *first = std::mem::take(first).with("start", start).with("type", style);
        }
        for list in &mut found {
            if !tight && !list.is("taskList") {
                *list = std::mem::take(list).with("tight", false);
            }
        }
        out.done.extend(found);
    }

    fn item(&mut self, element: &Element, marks: &Marks) -> (Option<bool>, Vec<Node>) {
        let outer = self.checkbox.take();
        let mut content = as_item(self.part(|reader, inner| reader.children(element.node, marks, inner)));
        let inside = std::mem::replace(&mut self.checkbox, outer);
        let is = |name: &str, value: &str| element.attr(name).as_deref() == Some(value);
        let mut checked = if is("data-type", "taskItem") {
            Some(is("data-checked", "true"))
        } else if is("role", "checkbox") {
            Some(is("aria-checked", "true"))
        } else {
            inside
        };
        if self.notion && checked.is_none() {
            let line = &mut content[0].content;
            let text = line.first().and_then(|first| first.text.as_deref()).unwrap_or_default();
            let found = [("[ ]", false), ("[x]", true)].into_iter().find_map(|(mark, state)| {
                let rest = text.strip_prefix(mark)?;
                (rest.is_empty() || rest.starts_with(' ')).then(|| (state, rest.trim_start().to_owned()))
            });
            if let Some((state, rest)) = found {
                checked = Some(state);
                if rest.is_empty() {
                    line.remove(0);
                } else {
                    line[0].text = Some(rest);
                }
            }
        }
        (checked, content)
    }

    /// There is no table block yet, so every row becomes a line of text.
    fn table(&mut self, table: &Handle, marks: &Marks, out: &mut Blocks) {
        out.flush(self.kind);
        let mut rows: Vec<Vec<Vec<Node>>> = Vec::new();
        self.level += 1;
        for part in table.children.borrow().iter() {
            let name = Element::of(part).name;
            if name == "caption" {
                self.node(part, marks, out);
                continue;
            }
            // The parser always puts rows in a body.
            for row in part
                .children
                .borrow()
                .iter()
                .filter(|row| Element::of(row).name == "tr")
            {
                let cells = row.children.borrow();
                let cells = cells
                    .iter()
                    .filter(|cell| matches!(Element::of(cell).name.as_str(), "td" | "th"));
                rows.push(
                    cells
                        .map(|cell| self.part(|reader, inner| reader.children(cell, marks, inner)))
                        .collect(),
                );
            }
        }
        self.level -= 1;
        let is_line = |cell: &Vec<Node>| cell.len() <= 1 && cell.iter().all(Node::is_text_block);
        for mut row in rows {
            row.retain(|cell| !cell.is_empty());
            // Tables also arrange whole pages, and then hold more than words.
            if row.len() < 2 || !row.iter().all(is_line) {
                out.done.extend(row.into_iter().flatten());
                continue;
            }
            let mut content = Vec::new();
            for (index, cell) in row.into_iter().enumerate() {
                if index > 0 {
                    content.push(Node::text(" | ", vec![]));
                }
                content.extend(cell.into_iter().flat_map(|block| block.content));
            }
            out.done.push(Node::new("paragraph", Line::of(&content).into_nodes()));
        }
    }

    /// An image with its caption. Other things in a figure are blocks of their own.
    fn figure(&mut self, element: &Element, marks: &Marks, out: &mut Blocks) {
        out.flush(self.kind);
        let before = out.done.len();
        let is_caption = |child: &&Handle| Element::of(child).name == "figcaption";
        let children = element.node.children.borrow();
        for child in children.iter().filter(|child| !is_caption(child)) {
            self.node(child, marks, out);
        }
        out.flush(self.kind);

        let mut captions = Blocks::default();
        for child in children.iter().filter(is_caption) {
            self.node(child, marks, &mut captions);
        }
        let captions = captions.finish();
        match &mut out.done[before..] {
            [image] if image.is("image") && captions.iter().all(Node::is_text_block) => {
                let words: Vec<String> = captions.iter().map(Node::plain_text).collect();
                let image = std::mem::take(image)
                    .with("caption", safe_caption(&words.join(" ")))
                    .with("align", element.attr("data-align").as_deref().and_then(safe_align));
                out.done[before] = image;
            }
            _ => out.done.extend(captions),
        }
    }

    fn image(&mut self, element: &Element, marks: &Marks, out: &mut Blocks) {
        let alt = element.attr("alt").filter(|alt| !alt.is_empty());
        if element.has_class("emoji") {
            self.push_text(alt.as_deref().unwrap_or_default(), marks, out);
            return;
        }
        // The drawn checkbox of a task in Google Docs.
        let role = element.attr("aria-roledescription").unwrap_or_default();
        let (width, height) = (element.size("width"), element.size("height"));
        let counts_readers = width == Some(1.into()) && height == Some(1.into());
        let src = element.attr("src");
        let Some(src) = src
            .as_deref()
            .and_then(safe_image)
            .filter(|_| !role.contains("checkbox") && !counts_readers)
        else {
            return;
        };
        let image = Node::new("image", vec![])
            .with("src", src)
            .with("alt", alt)
            .with("title", element.attr("title"))
            .with("width", width)
            .with("height", height);
        out.push(self.kind, image);
    }
}

fn line_break(marks: &Marks) -> Node {
    let mut node = Node::new("hardBreak", vec![]);
    node.marks = marks.to_vec();
    node
}

fn math(latex: &str) -> Node {
    Node::new("math", vec![]).with("latex", latex)
}

/// Groups items into lists. Those with a checkbox are tasks.
fn lists(items: Vec<(Option<bool>, Vec<Node>)>, kind: &str) -> Vec<Node> {
    let mut lists: Vec<Node> = Vec::new();
    for (checked, content) in items {
        let (kind, item) = match checked {
            Some(checked) => ("taskList", Node::new("taskItem", content).with("checked", checked)),
            None => (kind, Node::new("listItem", content)),
        };
        match lists.last_mut() {
            Some(last) if last.is(kind) => last.content.push(item),
            _ => lists.push(Node::new(kind, vec![item])),
        }
    }
    lists
}

/// Word only notes the level of each item, so the nesting has to be worked out.
fn word_lists(items: Vec<Node>) -> Vec<Node> {
    let level = |item: &Node| item.attrs.get("level").and_then(Value::as_u64).unwrap_or(1);
    let mut lists: Vec<Node> = Vec::new();
    let mut items = items.into_iter().peekable();
    let base = items.peek().map_or(1, level);
    while let Some(item) = items.next() {
        let kind = if item.flag("ordered") {
            "orderedList"
        } else {
            "bulletList"
        };
        let start = item.attrs.get("start").filter(|start| **start != 1).cloned();
        let mut content = item.content;
        let mut deeper = Vec::new();
        while let Some(next) = items.next_if(|next| level(next) > base) {
            deeper.push(next);
        }
        if !deeper.is_empty() {
            content.extend(word_lists(deeper));
        }
        let item = Node::new("listItem", content);
        match lists.last_mut() {
            Some(last) if last.is(kind) => last.content.push(item),
            _ => {
                let list = Node::new(kind, vec![item]);
                lists.push(if kind == "orderedList" {
                    list.with("start", start)
                } else {
                    list
                });
            }
        }
    }
    lists
}

/// A player, whether as our own element or as the frame that YouTube offers to copy.
fn youtube(element: &Element) -> Option<Node> {
    let number = |name: &str| element.attr(name)?.trim_end_matches("px").parse::<u32>().ok();
    if let Some(src) = element.attr("data-src") {
        let video = Node::new("youtube", vec![]).with("src", safe_url(&src)?);
        let attrs = [
            ("start", "data-start"),
            ("width", "data-width"),
            ("height", "data-height"),
        ];
        return Some(
            attrs
                .iter()
                .fold(video, |video, (name, from)| video.with(name, number(from))),
        );
    }
    let src = element.attr("src")?;
    let address = src
        .trim_start_matches("https:")
        .trim_start_matches("http:")
        .trim_start_matches("//");
    let (host, path) = address.split_once('/')?;
    if !["youtube.com", "youtube-nocookie.com"].contains(&host.trim_start_matches("www.")) {
        return None;
    }
    let (id, query) = path.strip_prefix("embed/")?.split_once('?').unwrap_or((&path[6..], ""));
    let is_id = !id.is_empty()
        && id
            .chars()
            .all(|char| char.is_ascii_alphanumeric() || "-_".contains(char));
    let start = query
        .split('&')
        .find_map(|part| part.strip_prefix("start=")?.parse::<u32>().ok());
    is_id.then(|| {
        Node::new("youtube", vec![])
            .with("src", format!("https://www.youtube.com/watch?v={id}"))
            .with("start", start)
            .with("width", number("width"))
            .with("height", number("height"))
    })
}

struct Element<'a> {
    node: &'a Handle,
    /// Empty for anything that is not an element.
    name: String,
    styles: Vec<(String, String)>,
}

impl<'a> Element<'a> {
    fn of(node: &'a Handle) -> Self {
        let name = match &node.data {
            NodeData::Element { name, .. } => name.local.to_string(),
            _ => String::new(),
        };
        let mut element = Self {
            node,
            name,
            styles: Vec::new(),
        };
        for part in element.attr("style").unwrap_or_default().split(';') {
            if let Some((name, value)) = part.split_once(':') {
                let value = value.trim().trim_end_matches("!important").trim_end();
                element
                    .styles
                    .push((name.trim().to_ascii_lowercase(), value.to_owned()));
            }
        }
        element
    }

    fn attr(&self, wanted: &str) -> Option<String> {
        let NodeData::Element { attrs, .. } = &self.node.data else {
            return None;
        };
        let attrs = attrs.borrow();
        let attr = attrs.iter().find(|attr| &*attr.name.local == wanted)?;
        Some(attr.value.to_string())
    }

    /// The value of a style in lower case, for those of which the values are keywords.
    fn style(&self, wanted: &str) -> Option<&str> {
        let (_, value) = self.styles.iter().rev().find(|(name, _)| name == wanted)?;
        const KEYWORDS: [&str; 9] = [
            "pre",
            "pre-wrap",
            "break-spaces",
            "normal",
            "nowrap",
            "ignore",
            "none",
            "bold",
            "italic",
        ];
        // Word writes `Ignore`.
        Some(
            KEYWORDS
                .iter()
                .find(|word| word.eq_ignore_ascii_case(value))
                .copied()
                .unwrap_or(value),
        )
    }

    fn has_class(&self, wanted: &str) -> bool {
        self.attr("class")
            .is_some_and(|classes| classes.split_whitespace().any(|class| class == wanted))
    }

    fn is_hidden(&self) -> bool {
        self.style("display") == Some("none") || self.style("mso-hide") == Some("all")
    }

    fn is_monospaced(&self) -> bool {
        self.style("font-family")
            .is_some_and(|family| family.to_ascii_lowercase().contains("mono"))
    }

    /// Sizes are whole pixels or a percentage. Anything else is up to the page it came from.
    fn size(&self, name: &str) -> Option<Value> {
        let value = self.attr(name)?;
        match value.strip_suffix('%') {
            Some(share) => share.parse::<f32>().ok().map(|_| value.clone().into()),
            None => value.parse::<u32>().ok().map(Value::from),
        }
    }

    fn language(&self) -> Option<String> {
        let classes = self.attr("class").unwrap_or_default();
        let class = classes
            .split_whitespace()
            .find_map(|class| class.strip_prefix("language-").or_else(|| class.strip_prefix("lang-")));
        class
            .map(str::to_owned)
            .or_else(|| self.attr("data-language"))
            .filter(|name| !name.is_empty())
    }

    /// The marks that this element adds to those around it.
    fn marks(&self, around: &Marks) -> Marks {
        let mut marks = around.to_vec();
        let in_link = self.name == "a" || marks.iter().any(|mark| mark.kind == "link");
        let mut add = |mark: Mark| add_mark(&mut marks, mark);
        match self.name.as_str() {
            "b" | "strong" => add(Mark::new("bold")),
            "i" | "em" => add(Mark::new("italic")),
            "s" | "strike" | "del" => add(Mark::new("strike")),
            "u" | "ins" => add(Mark::new("underline")),
            "code" | "kbd" | "samp" | "tt" => add(Mark::new("code")),
            "mark" => {
                let color = self
                    .attr("data-color")
                    .or_else(|| self.style("background-color").map(str::to_owned));
                add(Mark::new("highlight").with("color", color.as_deref().and_then(safe_color)));
            }
            "a" => {
                if let Some(href) = self.attr("href").as_deref().and_then(safe_url) {
                    add(Mark::new("link").with("href", href).with("title", self.attr("title")));
                }
            }
            _ => {}
        }
        // Links are underlined everywhere, which says nothing about the text.
        let lines = [self.style("text-decoration"), self.style("text-decoration-line")];
        let has_line = |name: &str| lines.iter().flatten().any(|value| value.contains(name));
        if has_line("line-through") {
            add(Mark::new("strike"));
        }
        if has_line("underline") && !in_link {
            add(Mark::new("underline"));
        }
        if self.style("font-style") == Some("italic") {
            add(Mark::new("italic"));
        }
        // Other editors write the color of all their text. Alone, or as our own attribute, it was chosen.
        let own_color = self.attr("data-color").filter(|_| self.name == "span");
        let only = |name: &str| self.style(name).filter(|_| self.styles.len() == 1).map(str::to_owned);
        let color = own_color.or_else(|| only("color").filter(|color| !is_default(color)));
        if let Some(color) = color.as_deref().and_then(safe_color) {
            add(Mark::new("textStyle").with("color", color));
        }
        let highlight = self
            .style("mso-highlight")
            .map(str::to_owned)
            .or_else(|| only("background-color"));
        let highlight = highlight.filter(|color| color != "transparent" && !is_default(color));
        if let Some(color) = highlight.as_deref().and_then(safe_color) {
            add(Mark::new("highlight").with("color", color));
        }
        let weight = self.style("font-weight");
        match weight.map(|weight| (weight, weight.parse::<u32>())) {
            Some(("bold" | "bolder", _)) => add(Mark::new("bold")),
            Some((_, Ok(600..))) => add(Mark::new("bold")),
            // Google Docs wraps everything in <b style="font-weight:normal">.
            Some(("normal", _) | (_, Ok(..600))) => marks.retain(|mark| mark.kind != "bold"),
            _ => {}
        }
        if self.style("font-style") == Some("normal") {
            marks.retain(|mark| mark.kind != "italic");
        }
        Rc::new(marks)
    }
}

/// Black or white text only says that the page it came from was light or dark.
fn is_default(color: &str) -> bool {
    let color = color.to_ascii_lowercase().replace(' ', "");
    [
        "black",
        "white",
        "#000",
        "#fff",
        "#000000",
        "#ffffff",
        "rgb(0,0,0)",
        "rgb(255,255,255)",
        "windowtext",
        "inherit",
        "initial",
        "unset",
        "currentcolor",
        "auto",
    ]
    .contains(&color.as_str())
}

/// All text inside, however deep.
fn text_of(node: &Handle) -> String {
    let mut out = String::new();
    let mut waiting = vec![Rc::clone(node)];
    while let Some(node) = waiting.pop() {
        if let NodeData::Text { contents } = &node.data {
            out.push_str(&contents.borrow());
        }
        waiting.extend(node.children.borrow().iter().rev().cloned());
    }
    out
}

/// The source of an equation, which KaTeX, Wikipedia and others hide inside it.
fn latex_of(node: &Handle) -> Option<String> {
    let mut waiting = vec![Rc::clone(node)];
    while let Some(node) = waiting.pop() {
        let element = Element::of(&node);
        if element.name == "annotation" && element.attr("encoding").as_deref() == Some("application/x-tex") {
            return Some(text_of(&node).trim().to_owned());
        }
        waiting.extend(node.children.borrow().iter().rev().cloned());
    }
    None
}

fn code_text(node: &Handle, out: &mut String, level: usize) {
    if level > MAX_LEVEL {
        out.push_str(&text_of(node));
        return;
    }
    for child in node.children.borrow().iter() {
        if let NodeData::Text { contents } = &child.data {
            out.push_str(&contents.borrow().replace('\r', ""));
            continue;
        }
        match Element::of(child).name.as_str() {
            "br" => out.push('\n'),
            "div" | "p" | "li" | "tr" => {
                let new_line = |out: &mut String| {
                    if !out.is_empty() && !out.ends_with('\n') {
                        out.push('\n');
                    }
                };
                new_line(out);
                let before = out.len();
                code_text(child, out, level + 1);
                // An empty line of its own.
                if out.len() == before {
                    out.push('\n');
                }
                new_line(out);
            }
            _ => code_text(child, out, level + 1),
        }
    }
}
