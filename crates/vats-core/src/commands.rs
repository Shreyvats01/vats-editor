//! Commands behind the menus. They follow `prosemirror-commands` and `prosemirror-transform`, and the
//! tests in `packages/engine` compare the results with those packages.

use prosemirror::dynamic::types::Dyn;
use prosemirror::dynamic::{DynamicMark, DynamicNode, DynamicNodeType};
use prosemirror::model::{ContentMatch, Fragment, Mark, Node, NodeType, Slice};
use prosemirror::transform::structure::can_change_type;
use prosemirror::transform::{Mappable, MarkOrType, RemoveMarkStep, ReplaceAroundStep, ReplaceStep, Span, Transform};
use serde_json::Value;

use crate::steps::{self, Step, allows, push_mark_step};
use crate::{Error, Selection};

fn ordered(range: Selection) -> (usize, usize) {
    (range.anchor.min(range.head), range.anchor.max(range.head))
}

pub fn toggle_mark(transform: &mut Transform<Dyn>, range: Selection, mark: &DynamicMark) -> Result<(), Error> {
    let (from, to) = ordered(range);
    if transform.doc.range_has_mark(from, to, mark.r#type()) {
        transform.remove_mark(from, to, Some(MarkOrType::MarkType(mark.r#type())));
        return Ok(());
    }
    let (from, to) = without_outer_spaces(&transform.doc, from, to);
    let mut steps = Vec::new();
    transform.doc.nodes_between(
        from,
        to,
        &mut |node, pos, parent, _| {
            let has_mark = node.marks().is_some_and(|marks| marks.contains(mark));
            if node.is_inline() && !has_mark && allows(parent, mark) {
                let span = Span {
                    from: pos.max(from),
                    to: (pos + node.node_size()).min(to),
                };
                push_mark_step(&mut steps, true, span, mark);
            }
            true
        },
        0,
    );
    steps.into_iter().try_for_each(|step| steps::apply(transform, step))
}

/// Leaves out spaces at the ends of the range, unless there is nothing else in it.
fn without_outer_spaces(doc: &DynamicNode, from: usize, to: usize) -> (usize, usize) {
    let (Ok(start), Ok(end)) = (doc.resolve(from), doc.resolve(to)) else {
        return (from, to);
    };
    let after = start.node_after().map(|node| text_of(&node)).unwrap_or_default();
    let before = end.node_before().map(|node| text_of(&node)).unwrap_or_default();
    // Every space is a single UTF-16 unit, so counting characters counts positions.
    let leading = after.chars().take_while(|char| is_js_space(*char)).count();
    let trailing = before.chars().rev().take_while(|char| is_js_space(*char)).count();
    if from + leading < to {
        (from + leading, to - trailing)
    } else {
        (from, to)
    }
}

fn text_of(node: &DynamicNode) -> String {
    node.text_node()
        .map(|node| node.text.as_str().to_owned())
        .unwrap_or_default()
}

/// The characters that `\s` matches in JavaScript.
fn is_js_space(char: char) -> bool {
    char == '\u{feff}' || (char.is_whitespace() && char != '\u{85}')
}

pub fn set_block_type(
    transform: &mut Transform<Dyn>,
    range: Selection,
    node_type: DynamicNodeType,
    attrs: &Value,
) -> Result<(), Error> {
    let (from, to) = ordered(range);
    let mut blocks = Vec::new();
    transform.doc.nodes_between(
        from,
        to,
        &mut |node, pos, _, _| {
            if node.is_textblock() && !node.same_markup(&in_type(node, node_type, attrs)) {
                blocks.push((pos, node.clone()));
            }
            true
        },
        0,
    );
    blocks
        .into_iter()
        .try_for_each(|(pos, block)| change_block(transform, pos, &block, node_type, attrs))
}

/// An empty block of the new type, which is still the same block to whoever refers to it.
fn in_type(block: &DynamicNode, node_type: DynamicNodeType, attrs: &Value) -> DynamicNode {
    let changed = node_type.create(attrs.clone(), None, block.marks());
    match block.attrs.get("id") {
        Some(id) if changed.attrs.get("id").is_some() => changed.with_attr("id", id.clone()),
        _ => changed,
    }
}

/// How line breaks inside a block have to change to survive in the new type.
#[derive(Clone, Copy, PartialEq)]
enum LineBreaks {
    Keep,
    ToNewlines,
    FromNewlines,
}

fn change_block(
    transform: &mut Transform<Dyn>,
    pos: usize,
    block: &DynamicNode,
    node_type: DynamicNodeType,
    attrs: &Value,
) -> Result<(), Error> {
    if !can_change_type::<Dyn>(&transform.doc, transform.mapping.map(pos, 1), node_type) {
        return Ok(());
    }
    let break_type = transform.doc.find_linebreak_replacement_type();
    let preformatted = node_type.whitespace().as_deref() == Some("pre");
    let line_breaks = match break_type {
        Some(break_type) => match (preformatted, node_type.content_match().match_type(break_type).is_some()) {
            (true, false) => LineBreaks::ToNewlines,
            (false, true) => LineBreaks::FromNewlines,
            _ => LineBreaks::Keep,
        },
        None => LineBreaks::Keep,
    };

    if line_breaks == LineBreaks::ToNewlines {
        let mut inner = pos + 1;
        for child in block.content().into_iter().flat_map(Fragment::children) {
            if Some(child.r#type()) == break_type {
                let start = transform.mapping.map(inner, 1);
                replace_inline(transform, start, DynamicNode::text("\n"))?;
            }
            inner += child.node_size();
        }
    }

    let start = transform.mapping.map(pos, 1);
    clear_incompatible(
        transform,
        start,
        node_type,
        line_breaks == LineBreaks::Keep && !preformatted,
    )?;

    let (start, end) = (
        transform.mapping.map(pos, 1),
        transform.mapping.map(pos + block.node_size(), 1),
    );
    let changed = in_type(block, node_type, attrs);
    let step = Step::ReplaceAround(ReplaceAroundStep {
        span: Span { from: start, to: end },
        gap_from: start + 1,
        gap_to: end - 1,
        slice: Slice::new(Fragment::from(vec![changed]), 0, 0),
        insert: 1,
        structure: true,
    });
    steps::apply(transform, step)?;

    if let (LineBreaks::FromNewlines, Some(break_type)) = (line_breaks, break_type) {
        for newline in newlines(block) {
            let start = transform.mapping.map(pos + 1 + newline, 1);
            replace_inline(transform, start, break_type.create(Value::Null, None, None))?;
        }
    }
    Ok(())
}

/// Offsets of the line break characters in the text of a block.
fn newlines(block: &DynamicNode) -> Vec<usize> {
    let mut offsets = Vec::new();
    let mut offset = 0;
    for child in block.content().into_iter().flat_map(Fragment::children) {
        match child.text_node() {
            Some(text) => {
                for char in text.text.as_str().chars() {
                    if matches!(char, '\n' | '\r') {
                        offsets.push(offset);
                    }
                    offset += char.len_utf16();
                }
            }
            None => offset += child.node_size(),
        }
    }
    offsets
}

fn replace_inline(transform: &mut Transform<Dyn>, start: usize, node: DynamicNode) -> Result<(), Error> {
    replace(transform, start, start + 1, vec![node])
}

fn replace(transform: &mut Transform<Dyn>, from: usize, to: usize, nodes: Vec<DynamicNode>) -> Result<(), Error> {
    let step = Step::Replace(ReplaceStep {
        span: Span { from, to },
        slice: Slice::new(Fragment::from(nodes), 0, 0),
        structure: false,
    });
    steps::apply(transform, step)
}

/// Removes marks and content that the new type does not allow, and fills in content it requires.
fn clear_incompatible(
    transform: &mut Transform<Dyn>,
    pos: usize,
    node_type: DynamicNodeType,
    newlines_to_spaces: bool,
) -> Result<(), Error> {
    let Some(block) = transform.doc.node_at(pos).cloned() else {
        return Ok(());
    };
    let mut content = node_type.content_match();
    let mut inner = pos + 1;
    let mut replacements = Vec::new();
    for child in block.content().into_iter().flat_map(Fragment::children) {
        let end = inner + child.node_size();
        if let Some(next) = content.match_type(child.r#type()) {
            content = next;
            let marks = child.marks().into_iter().flatten();
            for mark in marks.filter(|mark| !node_type.allows_mark_type(mark.r#type())) {
                let span = Span { from: inner, to: end };
                let mark = mark.clone();
                steps::apply(transform, Step::RemoveMark(RemoveMarkStep { span, mark }))?;
            }
            if newlines_to_spaces && let Some(text) = child.text_node() {
                let mut at = inner;
                for char in text.text.as_str().chars() {
                    if matches!(char, '\n' | '\r') {
                        replacements.push((at, at + 1, vec![DynamicNode::text(" ")]));
                    }
                    at += char.len_utf16();
                }
            }
        } else {
            replacements.push((inner, end, Vec::new()));
        }
        inner = end;
    }
    if !content.valid_end()
        && let Some(fill) = content.fill_before(&Fragment::new(), true, 0)
    {
        replace(transform, inner, inner, fill.children().to_vec())?;
    }
    replacements
        .into_iter()
        .rev()
        .try_for_each(|(from, to, nodes)| replace(transform, from, to, nodes))
}
