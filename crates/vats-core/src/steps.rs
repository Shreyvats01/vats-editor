//! Fills the gaps between the `prosemirror` crate and the JavaScript library it follows: steps are
//! checked before they run, because the crate panics on some of them, and marks survive an undo.

use prosemirror::dynamic::types::Dyn;
use prosemirror::dynamic::{DynamicMark, DynamicNode, DynamicSchema};
use prosemirror::model::{Fragment, Mark, Node, Slice};
use prosemirror::transform::{AddMarkStep, RemoveMarkStep, Span, Transform};
use serde::de::DeserializeOwned;
use serde_json::{Map, Value};

use crate::Error;

pub type Step = prosemirror::transform::Step<Dyn>;

/// Default attributes by type name. The crate keeps documents as they were written, but two marks with
/// and without a default attribute have to count as the same.
pub struct Defaults {
    nodes: Map<String, Value>,
    marks: Map<String, Value>,
}

impl Defaults {
    pub fn new(schema: &Value) -> Self {
        let collect = |types: &Value| {
            let types = types.as_object().into_iter().flatten();
            types
                .filter_map(|(name, spec)| {
                    let attrs = spec["attrs"].as_object()?.iter();
                    let defaults: Map<String, Value> = attrs
                        .filter_map(|(attr, spec)| Some((attr.clone(), spec.get("default")?.clone())))
                        .collect();
                    (!defaults.is_empty()).then(|| (name.clone(), Value::Object(defaults)))
                })
                .collect()
        };
        Self {
            nodes: collect(&schema["nodes"]),
            marks: collect(&schema["marks"]),
        }
    }

    pub fn fill_node(&self, node: &mut Value) {
        fill_attrs(&self.nodes, node);
        for mark in items(node, "marks") {
            fill_attrs(&self.marks, mark);
        }
        for child in items(node, "content") {
            self.fill_node(child);
        }
    }

    pub fn fill_mark(&self, mark: &mut Value) {
        fill_attrs(&self.marks, mark);
    }

    fn fill_step(&self, step: &mut Value) {
        if let Some(mark) = step.get_mut("mark") {
            self.fill_mark(mark);
        }
        if let Some(slice) = step.get_mut("slice") {
            for node in items(slice, "content") {
                self.fill_node(node);
            }
        }
    }
}

fn items<'a>(json: &'a mut Value, key: &str) -> impl Iterator<Item = &'a mut Value> {
    json.get_mut(key).and_then(Value::as_array_mut).into_iter().flatten()
}

fn fill_attrs(defaults: &Map<String, Value>, item: &mut Value) {
    let Some(defaults) = item["type"].as_str().and_then(|name| defaults.get(name)?.as_object()) else {
        return;
    };
    if !item["attrs"].is_object() {
        item["attrs"] = Value::Object(Map::new());
    }
    if let Some(attrs) = item["attrs"].as_object_mut() {
        for (name, value) in defaults {
            attrs.entry(name).or_insert_with(|| value.clone());
        }
    }
}

/// How deep brackets may nest. About 250 lists inside each other, which needs a tenth of the stack.
const MAX_DEPTH: usize = 1000;

/// Reads JSON with a higher limit on nesting than `serde_json` has. The crate reads nested lists as
/// several levels each, and its own limit of 128 is within reach of real documents.
pub fn parse_json<T: DeserializeOwned>(json: &str) -> Result<T, Error> {
    let (mut depth, mut in_string, mut escaped) = (0usize, false, false);
    for byte in json.bytes() {
        match byte {
            _ if escaped => escaped = false,
            b'\\' if in_string => escaped = true,
            b'"' => in_string = !in_string,
            b'[' | b'{' if !in_string => depth += 1,
            b']' | b'}' if !in_string => depth = depth.saturating_sub(1),
            _ => {}
        }
        if depth > MAX_DEPTH {
            return Err(Error::TooDeep);
        }
    }
    let mut deserializer = serde_json::Deserializer::from_str(json);
    deserializer.disable_recursion_limit();
    Ok(T::deserialize(&mut deserializer)?)
}

/// Reads the steps of an edit. A `markSet` step becomes the mark steps it consists of.
pub fn parse(json: &str, defaults: &Defaults) -> Result<Vec<Step>, Error> {
    let mut steps = Vec::new();
    for mut step in parse_json::<Vec<Value>>(json)? {
        let parts = match step.get_mut("steps").and_then(Value::as_array_mut) {
            Some(parts) => std::mem::take(parts),
            None => vec![step],
        };
        for mut step in parts {
            defaults.fill_step(&mut step);
            steps.push(serde_json::from_value(step)?);
        }
    }
    Ok(steps)
}

pub fn parse_mark(schema: &DynamicSchema, defaults: &Defaults, json: &str) -> Result<DynamicMark, Error> {
    let mut mark = parse_json(json)?;
    defaults.fill_mark(&mut mark);
    schema
        .mark_from_json(&mark)
        .map_err(|error| Error::Schema(error.to_string()))
}

pub fn apply(transform: &mut Transform<Dyn>, step: Step) -> Result<(), Error> {
    check(&step, &transform.doc).map_err(|reason| Error::Step(reason.to_owned()))?;
    if let Step::Attr(step) = &step {
        let node = transform.doc.node_at(step.pos);
        if node.is_some_and(|node| node.attrs_json().get(&step.attr).is_none()) {
            // The original library ignores attributes that the schema does not have.
            return Ok(());
        }
    }
    transform
        .maybe_step(step)
        .map_or(Ok(()), |reason| Err(Error::Step(reason)))
}

/// Refuses steps that would make the crate panic.
fn check(step: &Step, doc: &DynamicNode) -> Result<(), &'static str> {
    match step {
        Step::Replace(step) => check_replace(doc, step.span, &step.slice),
        Step::ReplaceAround(step) => {
            let ordered =
                step.span.from <= step.gap_from && step.gap_from <= step.gap_to && step.gap_to <= step.span.to;
            if !ordered {
                return Err("its gap is outside its range");
            }
            check_range(doc, step.span)?;
            check_range(
                doc,
                Span {
                    from: step.gap_from,
                    to: step.gap_to,
                },
            )?;
            check_slice(&step.slice)?;
            if step.insert > step.slice.size() {
                return Err("its content does not fit in its slice");
            }
            check_character(&step.slice.content, step.insert + step.slice.open_start)
        }
        Step::AddMark(step) => check_range(doc, step.span),
        Step::RemoveMark(step) => check_range(doc, step.span),
        Step::AddNodeMark(step) => check_node(doc, step.pos),
        Step::RemoveNodeMark(step) => check_node(doc, step.pos),
        Step::Attr(step) => match doc.node_at(step.pos) {
            Some(node) if node.is_text() => Err("text has no attributes"),
            _ => check_node(doc, step.pos),
        },
        Step::DocAttr(_) => Ok(()),
    }
}

fn check_replace(doc: &DynamicNode, span: Span, slice: &Slice<Dyn>) -> Result<(), &'static str> {
    check_range(doc, span)?;
    check_slice(slice)?;
    let depth = |pos| doc.resolve(pos).map(|pos| pos.depth).unwrap_or_default();
    let (from, to) = (depth(span.from), depth(span.to));
    if slice.open_start > from || slice.open_end > to || from - slice.open_start != to - slice.open_end {
        return Err("its open ends do not match the document");
    }
    Ok(())
}

fn check_range(doc: &DynamicNode, span: Span) -> Result<(), &'static str> {
    if span.from > span.to {
        return Err("its range is reversed");
    }
    check_position(doc, span.from)?;
    check_position(doc, span.to)
}

fn check_position(doc: &DynamicNode, pos: usize) -> Result<(), &'static str> {
    let content = doc.content().ok_or("the document has no content")?;
    if pos > content.size() {
        return Err("a position is outside the document");
    }
    check_character(content, pos)
}

/// Positions count UTF-16 units, so one can fall between the two halves of an emoji. Rust text has no
/// such halves.
fn check_character(content: &Fragment<Dyn>, mut pos: usize) -> Result<(), &'static str> {
    for child in content.children() {
        let size = child.node_size();
        if pos == 0 {
            break;
        }
        if pos >= size {
            pos -= size;
        } else if let Some(text) = child.text_node() {
            for char in text.text.as_str().chars() {
                if pos == 0 {
                    break;
                }
                pos = pos
                    .checked_sub(char.len_utf16())
                    .ok_or("a position splits a character")?;
            }
            break;
        } else {
            return child
                .content()
                .map_or(Ok(()), |content| check_character(content, pos - 1));
        }
    }
    Ok(())
}

fn check_node(doc: &DynamicNode, pos: usize) -> Result<(), &'static str> {
    check_position(doc, pos)?;
    doc.node_at(pos).map(|_| ()).ok_or("there is no node at its position")
}

/// The slice must really have as many levels as it says are open.
fn check_slice(slice: &Slice<Dyn>) -> Result<(), &'static str> {
    let levels = |edge: fn(&Fragment<Dyn>) -> Option<&DynamicNode>| {
        std::iter::successors(edge(&slice.content), |node| node.content().and_then(edge))
            .take_while(|node| !node.is_leaf())
            .count()
    };
    let fits = slice.open_start <= levels(Fragment::first_child)
        && slice.open_end <= levels(Fragment::last_child)
        && slice.open_start + slice.open_end <= slice.content.size();
    if fits {
        Ok(())
    } else {
        Err("its slice is not open that far")
    }
}

/// The steps that take a step back, in the order to apply them. `doc` is the document before the step.
pub fn invert(step: &Step, doc: &DynamicNode) -> Vec<Step> {
    match step {
        Step::AddMark(step) => invert_add_mark(step, doc),
        Step::RemoveMark(step) => invert_remove_mark(step, doc),
        step => vec![step.invert(doc)],
    }
}

/// Only text that gains the mark loses it again, and gets back any marks the new one replaced.
fn invert_add_mark(step: &AddMarkStep<Dyn>, doc: &DynamicNode) -> Vec<Step> {
    let mut steps = Vec::new();
    for_each_inline(doc, step.span, |node, span| {
        let before = node.marks().cloned().unwrap_or_default();
        let mut after = before.clone();
        after.add(&step.mark);
        if after != before {
            push_mark_step(&mut steps, false, span, &step.mark);
            for lost in before.iter().filter(|mark| !after.contains(mark)) {
                push_mark_step(&mut steps, true, span, lost);
            }
        }
    });
    steps
}

fn invert_remove_mark(step: &RemoveMarkStep<Dyn>, doc: &DynamicNode) -> Vec<Step> {
    let mut steps = Vec::new();
    for_each_inline(doc, step.span, |node, span| {
        if node.marks().is_some_and(|marks| marks.contains(&step.mark)) {
            push_mark_step(&mut steps, true, span, &step.mark);
        }
    });
    steps
}

fn for_each_inline(doc: &DynamicNode, range: Span, mut visit: impl FnMut(&DynamicNode, Span)) {
    let callback = &mut |node: &DynamicNode, pos: usize, _: Option<&DynamicNode>, _: usize| {
        if node.is_inline() && node.is_atom() {
            let span = Span {
                from: pos.max(range.from),
                to: (pos + node.node_size()).min(range.to),
            };
            visit(node, span);
        }
        true
    };
    doc.nodes_between(range.from, range.to, callback, 0);
}

/// Adds a mark step, or extends the last one when it does the same to the text before it.
pub fn push_mark_step(steps: &mut Vec<Step>, add: bool, span: Span, mark: &DynamicMark) {
    match steps.last_mut() {
        Some(Step::AddMark(last)) if add && last.span.to == span.from && last.mark == *mark => {
            last.span.to = span.to;
        }
        Some(Step::RemoveMark(last)) if !add && last.span.to == span.from && last.mark == *mark => {
            last.span.to = span.to;
        }
        _ => {
            let mark = mark.clone();
            steps.push(if add {
                Step::AddMark(AddMarkStep { span, mark })
            } else {
                Step::RemoveMark(RemoveMarkStep { span, mark })
            });
        }
    }
}

/// The first range the steps change, in positions of the document before them.
pub fn first_change(transform: &Transform<Dyn>) -> Option<Span> {
    transform
        .steps
        .iter()
        .zip(&transform.mapping.maps)
        .find_map(|(step, map)| {
            let mut changed = None;
            map.for_each(|from, to, _, _| changed = Some(Span { from, to }));
            changed.or(match step {
                Step::AddMark(step) => Some(step.span),
                Step::RemoveMark(step) => Some(step.span),
                _ => None,
            })
        })
}

/// Whether the mark could apply to this node inside this parent.
pub fn allows(parent: Option<&DynamicNode>, mark: &DynamicMark) -> bool {
    use prosemirror::model::NodeType;
    parent.is_some_and(|parent| parent.r#type().allows_mark_type(mark.r#type()))
}
