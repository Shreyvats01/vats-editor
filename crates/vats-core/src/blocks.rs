//! Commands for whole blocks: move, duplicate, delete, nest, and turn into something else.
//!
//! They edit the tree directly. What changed is then reduced to one step, so that the page only draws
//! the blocks involved.

use prosemirror::dynamic::types::Dyn;
use prosemirror::dynamic::{DynamicNode, DynamicNodeType, DynamicSchema};
use prosemirror::model::{ContentMatch, Fragment, Node, NodeType, Slice};
use prosemirror::transform::{ReplaceStep, Span, Transform};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::steps::{self, Step};
use crate::{Error, Selection, commands};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum BlockCommand {
    MoveUp,
    MoveDown,
    Duplicate,
    Delete,
    Nest,
    Unnest,
}

/// What the types are for, worked out from the schema: a type with an `id` is a block, a block outside
/// the group `block` is a list item, and a type that holds such items is a list.
#[derive(Default)]
pub struct Roles {
    blocks: Vec<bool>,
    /// The type of the items, for types that are lists.
    items_of: Vec<Option<DynamicNodeType>>,
}

impl Roles {
    pub fn new(spec: &Value, schema: &DynamicSchema) -> Self {
        let mut roles = Self {
            blocks: Vec::new(),
            items_of: Vec::new(),
        };
        let specs = spec["nodes"].as_object();
        let is_item = |name: &str| {
            let spec = &spec["nodes"][name];
            let mut groups = spec["group"].as_str().unwrap_or_default().split_whitespace();
            spec["attrs"].get("id").is_some() && !groups.any(|group| group == "block")
        };
        for (name, spec) in specs.into_iter().flatten() {
            let Some(node_type) = schema.node_type(name) else {
                continue;
            };
            let content = spec["content"].as_str().unwrap_or_default();
            let first = content
                .split(|char: char| !char.is_alphanumeric() && char != '_')
                .next();
            let item = first
                .filter(|first| is_item(first))
                .and_then(|first| schema.node_type(first));
            let size = roles.blocks.len().max(node_type.idx + 1);
            roles.blocks.resize(size, false);
            roles.items_of.resize(size, None);
            roles.blocks[node_type.idx] = spec["attrs"].get("id").is_some();
            roles.items_of[node_type.idx] = item;
        }
        roles
    }

    fn has_id(&self, node: &DynamicNode) -> bool {
        self.blocks.get(node.type_idx).copied().unwrap_or_default()
    }

    fn items_of(&self, node: &DynamicNode) -> Option<DynamicNodeType> {
        self.items_of.get(node.type_idx).copied().flatten()
    }

    fn is_list(&self, node: &DynamicNode) -> bool {
        self.items_of(node).is_some()
    }

    fn is_item(&self, node: &DynamicNode) -> bool {
        self.items_of
            .iter()
            .flatten()
            .any(|item_type| item_type.idx == node.type_idx)
    }

    /// A block that holds other blocks, such as a quote.
    fn is_container(&self, node: &DynamicNode) -> bool {
        self.has_id(node) && !self.is_item(node) && !node.is_textblock() && !node.is_leaf()
    }
}

/// Neighbouring blocks: the children `first` to `last` of the node at the end of the path.
#[derive(Clone, Debug)]
struct Run {
    path: Vec<usize>,
    first: usize,
    last: usize,
}

/// A place in a run that is still the same place once the run has moved.
enum Spot {
    Start,
    End,
    /// Commands may add empty lines and change how lines break, so a block of text is known by its words,
    /// and by how many blocks before it have the same.
    Text {
        words: String,
        nth: usize,
        offset: usize,
    },
}

/// A changed document, with the blocks that the command was about.
struct Edited {
    doc: DynamicNode,
    first: DynamicNode,
    last: DynamicNode,
}

pub struct Editor<'a> {
    pub roles: &'a Roles,
    /// The type of the whole document.
    pub root: DynamicNodeType,
}

impl Editor<'_> {
    pub fn run(
        &self,
        transform: &mut Transform<Dyn>,
        selection: Selection,
        command: BlockCommand,
    ) -> Result<Option<Selection>, Error> {
        let Some((doc, run)) = self.find_run(&transform.doc, selection) else {
            return Ok(None);
        };
        let doc = &doc;
        let edited = match command {
            BlockCommand::MoveUp => self
                .above(doc, &run)
                .and_then(|(path, at)| self.moved(doc, &run, &path, at)),
            BlockCommand::MoveDown => self
                .below(doc, &run)
                .and_then(|(path, at)| self.moved(doc, &run, &path, at)),
            BlockCommand::Duplicate => Some(self.duplicated(doc, &run)),
            BlockCommand::Nest => self.nested(doc, &run),
            BlockCommand::Unnest => self.unnested(doc, &run),
            BlockCommand::Delete => {
                let doc = self.removed(doc, &run.path, run.first, run.last + 1 - run.first);
                replace_changed(transform, &doc)?;
                return Ok(None);
            }
        };
        finish(transform, selection, &run, edited)
    }

    /// Moves the selected blocks to a position between other blocks.
    pub fn move_to(
        &self,
        transform: &mut Transform<Dyn>,
        selection: Selection,
        target: usize,
    ) -> Result<Option<Selection>, Error> {
        let Some((doc, run)) = self.find_run(&transform.doc, selection) else {
            return Ok(None);
        };
        let doc = &doc;
        let Ok(place) = doc.resolve(target) else {
            return Ok(None);
        };
        let depth = if place.parent().is_textblock() {
            place.depth.saturating_sub(1)
        } else {
            place.depth
        };
        let path: Vec<usize> = (0..depth).map(|depth| place.index(depth)).collect();
        let mut at = place.index_after(depth);
        let mut path = path;
        // The text of a list item always comes first, so in front of it means in front of the item.
        if at == 0
            && self.roles.is_item(node_at(doc, &path))
            && let Some(index) = path.pop()
        {
            at = index;
        }
        let edited = self.moved(doc, &run, &path, at);
        finish(transform, selection, &run, edited)
    }

    pub fn turn_into(
        &self,
        transform: &mut Transform<Dyn>,
        selection: Selection,
        node_type: DynamicNodeType,
        attrs: &Value,
    ) -> Result<Option<Selection>, Error> {
        let Some((doc, run)) = self.find_run(&transform.doc, selection) else {
            return Ok(None);
        };
        let doc = &doc;
        let target = create(node_type, attrs, Vec::new());
        let parent = node_at(doc, &run.path);
        let in_quote = self.roles.is_container(parent);
        let nodes = &children(parent)[run.first..=run.last];

        if target.is_textblock() && !in_quote && nodes.iter().all(DynamicNode::is_textblock) {
            // Nothing moves, so the text itself can stay in place.
            let start = position_of(doc, &run.path) + sizes(&children(parent)[..run.first]);
            let range = Selection {
                anchor: start,
                head: start + sizes(nodes),
            };
            commands::set_block_type(transform, range, node_type, &target.attrs_json())?;
            return Ok(None);
        }

        let replacement = if target.is_textblock() {
            nodes.iter().flat_map(|node| self.to_text(node, &target)).collect()
        } else if let Some(item_type) = self.roles.items_of(&target) {
            if parent.r#type() == target.r#type() {
                return Ok(None);
            }
            self.to_list(nodes, &target, item_type)
        } else if self.roles.is_container(&target) && !in_quote {
            let content = nodes.iter().flat_map(|node| self.unwrapped(node)).collect();
            vec![with_children(&target, content)]
        } else {
            return Ok(None);
        };
        let replace_parent = self.roles.is_list(parent) || in_quote;
        let edited = self.replaced(doc, &run, replacement, replace_parent);
        finish(transform, selection, &run, edited)
    }

    /// The blocks that the selection touches, in the innermost parent that holds them all. They are looked
    /// up again after the command, so the document comes back with a copy of its own for each of them.
    fn find_run(&self, doc: &DynamicNode, selection: Selection) -> Option<(DynamicNode, Run)> {
        let (from, to) = (
            selection.anchor.min(selection.head),
            selection.anchor.max(selection.head),
        );
        let to = without_next_line(doc, from, to)?;
        let (start, end) = (doc.resolve(from).ok()?, doc.resolve(to).ok()?);
        let mut depth = start.shared_depth(to);
        if start.node(depth).inline_content() {
            depth = depth.checked_sub(1)?;
        }
        let mut first = start.index(depth);
        let mut last = if end.depth > depth || to == from {
            end.index(depth)
        } else {
            end.index(depth).checked_sub(1)?
        };
        // The first paragraph of a list item stands for the item.
        if first == 0 && self.roles.is_item(start.node(depth)) {
            depth -= 1;
            first = start.index(depth);
            last = first;
        }
        let path = (0..depth).map(|depth| start.index(depth)).collect();
        if first > last || last >= start.node(depth).child_count() {
            return None;
        }
        let run = Run { path, first, last };
        let doc = edit(doc, &run.path, |mut children| {
            for block in &mut children[first..=last] {
                *block = copy(block);
            }
            children
        });
        Some((doc, run))
    }

    /// Where the run goes when it moves up by one, as a parent and a place among its children.
    fn above(&self, doc: &DynamicNode, run: &Run) -> Option<(Vec<usize>, usize)> {
        let parent = node_at(doc, &run.path);
        // The text of a list item always comes first in it.
        let top = usize::from(self.roles.is_item(parent));
        if run.first > top {
            return Some((run.path.clone(), run.first - 1));
        }
        let (&index, outer) = run.path.split_last()?;
        if self.roles.is_list(parent) {
            let container = node_at(doc, outer);
            if index > usize::from(self.roles.is_item(container)) {
                return Some((outer.to_vec(), index - 1));
            }
            // First in a nested list: it moves above the item that holds the list.
            let (&index, outer) = outer.split_last()?;
            return Some((outer.to_vec(), index));
        }
        Some((outer.to_vec(), index))
    }

    fn below(&self, doc: &DynamicNode, run: &Run) -> Option<(Vec<usize>, usize)> {
        let parent = node_at(doc, &run.path);
        if run.last + 1 < parent.child_count() {
            return Some((run.path.clone(), run.last + 2));
        }
        let (&index, outer) = run.path.split_last()?;
        if self.roles.is_list(parent) {
            if index + 1 < node_at(doc, outer).child_count() {
                return Some((outer.to_vec(), index + 2));
            }
            let (&index, outer) = outer.split_last()?;
            return Some((outer.to_vec(), index + 1));
        }
        Some((outer.to_vec(), index + 1))
    }

    fn moved(&self, doc: &DynamicNode, run: &Run, path: &[usize], at: usize) -> Option<Edited> {
        let source = node_at(doc, &run.path);
        let nodes = children(source)[run.first..=run.last].to_vec();
        let removed = nodes.len();

        // A stand-in keeps the old place findable while the blocks go in at the new one.
        let stand_in = DynamicNode::text("moved");
        let without = edit(doc, &run.path, |mut children| {
            children.splice(run.first..=run.last, [stand_in.clone()]);
            children
        });
        let shifted = |index: usize| {
            if index > run.last { index + 1 - removed } else { index }
        };
        let (mut path, mut at) = (path.to_vec(), at);
        if path == run.path {
            if (run.first..=run.last + 1).contains(&at) {
                return None;
            }
            at = shifted(at);
        } else if path.starts_with(&run.path) {
            let step = &mut path[run.path.len()];
            if (run.first..=run.last).contains(step) {
                // Blocks cannot move into themselves.
                return None;
            }
            *step = shifted(*step);
        }

        let (nodes, first, last) = self.fitted(nodes, node_at(&without, &path), source)?;
        let with = edit(&without, &path, |children| self.spliced(children, at, 0, nodes));
        let mut old_path = path_to(&with, &stand_in)?;
        let index = old_path.pop()?;
        let doc = self.removed(&with, &old_path, index, 1);
        Some(Edited { doc, first, last })
    }

    /// Gives blocks the shape their new parent asks for: items in a list, and lists around items elsewhere.
    fn fitted(
        &self,
        nodes: Vec<DynamicNode>,
        parent: &DynamicNode,
        source: &DynamicNode,
    ) -> Option<(Vec<DynamicNode>, DynamicNode, DynamicNode)> {
        if let Some(item_type) = self.roles.items_of(parent) {
            let items: Vec<DynamicNode> = nodes.iter().flat_map(|node| self.to_items(node, item_type)).collect();
            let (first, last) = (items.first()?.clone(), items.last()?.clone());
            return Some((items, first, last));
        }
        let (first, last) = self.ends(&nodes)?;
        if self.roles.is_list(source) {
            return Some((vec![self.same_list(source, nodes)], first, last));
        }
        Some((nodes, first, last))
    }

    /// The first and the last block. A list may join another one, so there its items count.
    fn ends(&self, nodes: &[DynamicNode]) -> Option<(DynamicNode, DynamicNode)> {
        let (first, last) = (nodes.first()?, nodes.last()?);
        let first = if self.roles.is_list(first) {
            first.child(0)?
        } else {
            first
        };
        let last = if self.roles.is_list(last) {
            children(last).last()?
        } else {
            last
        };
        Some((first.clone(), last.clone()))
    }

    fn duplicated(&self, doc: &DynamicNode, run: &Run) -> Edited {
        let copies: Vec<DynamicNode> = children(node_at(doc, &run.path))[run.first..=run.last]
            .iter()
            .map(|node| self.without_ids(node))
            .collect();
        let (first, last) = (copies[0].clone(), copies[copies.len() - 1].clone());
        let doc = edit(doc, &run.path, |mut children| {
            children.splice(run.last + 1..run.last + 1, copies);
            children
        });
        Edited { doc, first, last }
    }

    /// A copy without ids. The page gives new ones to blocks that have none.
    fn without_ids(&self, node: &DynamicNode) -> DynamicNode {
        if node.is_leaf() && !self.roles.has_id(node) {
            return node.clone();
        }
        let copy = with_children(
            node,
            children(node).iter().map(|child| self.without_ids(child)).collect(),
        );
        self.with_id(&copy, Value::Null)
    }

    fn removed(&self, doc: &DynamicNode, path: &[usize], first: usize, count: usize) -> DynamicNode {
        // A list or quote does not stay behind empty.
        if count == node_at(doc, path).child_count()
            && let Some((&index, outer)) = path.split_last()
        {
            return self.removed(doc, outer, index, 1);
        }
        edit(doc, path, |children| {
            let left = self.spliced(children, first, count, Vec::new());
            if left.is_empty() {
                vec![default_block(doc)]
            } else {
                left
            }
        })
    }

    fn nested(&self, doc: &DynamicNode, run: &Run) -> Option<Edited> {
        let parent = node_at(doc, &run.path);
        let above = run.first.checked_sub(1)?;
        let before = parent.child(above)?;
        let mut path = run.path.clone();
        path.push(above);
        if self.roles.is_list(parent) {
            return self.moved(doc, run, &path, before.child_count());
        }
        // Below a list, a block can become part of its last item.
        if !self.roles.is_list(before) {
            return None;
        }
        let last_item = before.child_count().checked_sub(1)?;
        path.push(last_item);
        self.moved(doc, run, &path, before.child(last_item)?.child_count())
    }

    fn unnested(&self, doc: &DynamicNode, run: &Run) -> Option<Edited> {
        let (&index, outer) = run.path.split_last()?;
        let parent = node_at(doc, &run.path);
        let nodes = children(parent)[run.first..=run.last].to_vec();

        if self.roles.is_item(parent) {
            // What follows in the item has to come along, or it would end up above.
            let nodes = children(parent)[run.first..].to_vec();
            let (first, last) = self.ends(&children(parent)[run.first..=run.last])?;
            let (&list_index, container) = outer.split_last()?;
            let list = node_at(doc, outer);
            let item = with_children(parent, children(parent)[..run.first].to_vec());
            let mut above = children(list)[..index].to_vec();
            above.push(item);
            let mut parts = vec![with_children(list, above)];
            parts.extend(nodes);
            parts.extend(self.rest_of(list, index + 1));
            let doc = edit(doc, container, |children| self.spliced(children, list_index, 1, parts));
            return Some(Edited { doc, first, last });
        }
        if self.roles.is_list(parent) && !outer.is_empty() && self.roles.is_item(node_at(doc, outer)) {
            // Whatever comes below stays below, so it goes along inside the last item that moves out.
            let mut last = run.path.clone();
            last.push(run.last);
            let mut doc = doc.clone();
            for (path, next) in [(run.path.as_slice(), run.last + 1), (outer, index + 1)] {
                let count = node_at(&doc, path).child_count();
                if next < count {
                    let below = Run {
                        path: path.to_vec(),
                        first: next,
                        last: count - 1,
                    };
                    doc = self.moved(&doc, &below, &last, node_at(&doc, &last).child_count())?.doc;
                }
            }
            let (&item, list) = outer.split_last()?;
            return self.moved(&doc, run, list, item + 1);
        }
        let blocks = nodes.iter().flat_map(|node| self.lifted(node)).collect();
        self.replaced(doc, run, blocks, true)
    }

    /// Puts other nodes in place of the run. When they do not belong in the parent, it is split around them.
    fn replaced(&self, doc: &DynamicNode, run: &Run, nodes: Vec<DynamicNode>, split: bool) -> Option<Edited> {
        let (first, last) = self.ends(&nodes)?;
        let count = run.last + 1 - run.first;
        let doc = match run.path.split_last() {
            Some((&index, outer)) if split => {
                let parent = node_at(doc, &run.path);
                let mut parts = Vec::new();
                if run.first > 0 {
                    parts.push(with_children(parent, children(parent)[..run.first].to_vec()));
                }
                parts.extend(nodes);
                parts.extend(self.rest_of(parent, run.last + 1));
                edit(doc, outer, |children| self.spliced(children, index, 1, parts))
            }
            _ => edit(doc, &run.path, |children| {
                self.spliced(children, run.first, count, nodes)
            }),
        };
        Some(Edited { doc, first, last })
    }

    /// The part of a parent that ends up below blocks taken out of it. A quote gets a new id there.
    fn rest_of(&self, parent: &DynamicNode, from: usize) -> Option<DynamicNode> {
        let rest = children(parent)[from..].to_vec();
        if rest.is_empty() {
            return None;
        }
        Some(if self.roles.is_list(parent) {
            self.same_list(parent, rest)
        } else if from > 0 {
            self.with_id(&with_children(parent, rest), Value::Null)
        } else {
            with_children(parent, rest)
        })
    }

    /// Replaces children, and joins lists of the same kind that become neighbours.
    fn spliced(
        &self,
        mut children: Vec<DynamicNode>,
        at: usize,
        remove: usize,
        insert: Vec<DynamicNode>,
    ) -> Vec<DynamicNode> {
        let mut rest = children.split_off(at + remove).into_iter();
        children.truncate(at);
        for node in insert.into_iter().chain(rest.next()) {
            match children.last_mut() {
                Some(last) if self.roles.is_list(last) && last.same_markup(&node) => {
                    let joined = [self::children(last), self::children(&node)].concat();
                    *last = with_children(last, joined);
                }
                _ => children.push(node),
            }
        }
        children.extend(rest);
        children
    }

    /// The contents of a list item as blocks. The text takes over the id of the item.
    fn lifted(&self, node: &DynamicNode) -> Vec<DynamicNode> {
        if !self.roles.is_item(node) {
            return vec![node.clone()];
        }
        let mut blocks = children(node).to_vec();
        if let Some(text) = blocks.first_mut() {
            *text = self.with_id(text, node.attrs["id"].clone());
        }
        blocks
    }

    /// Takes a block out of its list or quote. The flag tells the text of a block from what it holds.
    fn opened(&self, node: &DynamicNode) -> Vec<(DynamicNode, bool)> {
        if self.roles.is_list(node) {
            return children(node).iter().flat_map(|item| self.opened(item)).collect();
        }
        if self.roles.is_item(node) {
            let blocks = self.lifted(node).into_iter().enumerate();
            return blocks.map(|(index, block)| (block, index == 0)).collect();
        }
        if self.roles.is_container(node) {
            return children(node).iter().flat_map(|child| self.opened(child)).collect();
        }
        vec![(node.clone(), true)]
    }

    fn unwrapped(&self, node: &DynamicNode) -> Vec<DynamicNode> {
        if self.roles.is_item(node) {
            self.lifted(node)
        } else if self.roles.is_container(node) {
            children(node).to_vec()
        } else {
            vec![node.clone()]
        }
    }

    fn to_text(&self, node: &DynamicNode, target: &DynamicNode) -> Vec<DynamicNode> {
        let blocks = self.opened(node).into_iter();
        blocks
            .map(|(block, own)| if own { self.retyped(&block, target) } else { block })
            .collect()
    }

    /// Changes the type of one text block, with the same care for line breaks and marks as in a document.
    fn retyped(&self, block: &DynamicNode, target: &DynamicNode) -> DynamicNode {
        if !block.is_textblock() {
            return block.clone();
        }
        let id = block.attrs.get("id").cloned().unwrap_or_default();
        let page = create(self.root, &Value::Null, vec![block.clone()]);
        let mut transform = Transform::new(page);
        let range = Selection {
            anchor: 0,
            head: block.node_size(),
        };
        let changed = commands::set_block_type(&mut transform, range, target.r#type(), &target.attrs_json());
        let block = match changed {
            Ok(()) => transform.doc.first_child().unwrap_or(block).clone(),
            Err(_) => block.clone(),
        };
        self.with_id(&block, id)
    }

    fn to_items(&self, node: &DynamicNode, item_type: DynamicNodeType) -> Vec<DynamicNode> {
        if node.r#type() == item_type {
            return vec![node.clone()];
        }
        let id = json!({ "id": node.attrs.get("id").cloned().unwrap_or_default() });
        if self.roles.is_item(node) {
            return vec![create(item_type, &id, children(node).to_vec())];
        }
        if self.roles.is_list(node) || self.roles.is_container(node) {
            return children(node)
                .iter()
                .flat_map(|child| self.to_items(child, item_type))
                .collect();
        }
        let Some(text_type) = (0..item_type.content_match().edge_count())
            .filter_map(|edge| item_type.content_match().edge(edge))
            .map(|(node_type, _)| node_type)
            .next()
        else {
            return vec![node.clone()];
        };
        let empty = create(text_type, &Value::Null, Vec::new());
        let content = if node.is_textblock() {
            vec![self.with_id(&self.retyped(node, &empty), Value::Null)]
        } else {
            vec![empty, node.clone()]
        };
        let id = if node.is_textblock() { id } else { Value::Null };
        vec![create(item_type, &id, content)]
    }

    /// Blocks without text, such as images, stay between the lists.
    fn to_list(&self, nodes: &[DynamicNode], list: &DynamicNode, item_type: DynamicNodeType) -> Vec<DynamicNode> {
        let mut parts: Vec<DynamicNode> = Vec::new();
        let mut nodes: Vec<DynamicNode> = nodes.to_vec();
        while let Some(at) = nodes.iter().position(|node| self.roles.is_container(node)) {
            let content = children(&nodes[at]).to_vec();
            nodes.splice(at..=at, content);
        }
        for node in nodes {
            if node.is_leaf() {
                parts.push(node);
                continue;
            }
            let items = self.to_items(&node, item_type);
            match parts.last_mut() {
                Some(last) if last.r#type() == list.r#type() => {
                    *last = with_children(last, [children(last), &items].concat());
                }
                _ => parts.push(with_children(list, items)),
            }
        }
        parts
    }

    /// A list like the given one, which counts from the beginning.
    fn same_list(&self, list: &DynamicNode, items: Vec<DynamicNode>) -> DynamicNode {
        let mut attrs = list.attrs_json();
        if let Some(attrs) = attrs.as_object_mut() {
            attrs.shift_remove("start");
        }
        create(list.r#type(), &attrs, items)
    }

    fn with_id(&self, node: &DynamicNode, id: Value) -> DynamicNode {
        if self.roles.has_id(node) {
            node.with_attr("id", id)
        } else {
            node.clone()
        }
    }
}

fn finish(
    transform: &mut Transform<Dyn>,
    selection: Selection,
    run: &Run,
    edited: Option<Edited>,
) -> Result<Option<Selection>, Error> {
    let Some(edited) = edited else {
        return Ok(None);
    };
    let doc = &transform.doc;
    let parent = node_at(doc, &run.path);
    let from = position_of(doc, &run.path) + sizes(&children(parent)[..run.first]);
    let to = from + sizes(&children(parent)[run.first..=run.last]);
    let (anchor, head) = (
        spot(doc, from, to, selection.anchor),
        spot(doc, from, to, selection.head),
    );

    replace_changed(transform, &edited.doc)?;
    let doc = &edited.doc;
    let ends = path_to(doc, &edited.first).zip(path_to(doc, &edited.last));
    Ok(ends.map(|(first, last)| {
        let from = position_of(doc, &first) - 1;
        let to = position_of(doc, &last) - 1 + edited.last.node_size();
        Selection {
            anchor: place(doc, from, to, &anchor),
            head: place(doc, from, to, &head),
        }
    }))
}

fn spot(doc: &DynamicNode, from: usize, to: usize, pos: usize) -> Spot {
    if pos <= from {
        return Spot::Start;
    }
    let mut blocks = text_blocks(doc, from, to);
    // A selection that reaches the next line without holding any of it ends with the last words before.
    let found = if pos > to {
        blocks.len().checked_sub(1)
    } else {
        blocks
            .iter()
            .position(|block| (block.start..=block.start + block.size).contains(&pos))
    };
    let Some(index) = found else {
        return Spot::End;
    };
    let block = blocks.swap_remove(index);
    blocks.truncate(index);
    Spot::Text {
        nth: blocks.iter().filter(|other| other.words == block.words).count(),
        offset: (pos - block.start).min(block.size),
        words: block.words,
    }
}

fn place(doc: &DynamicNode, from: usize, to: usize, spot: &Spot) -> usize {
    match spot {
        Spot::Start => from,
        Spot::End => to,
        Spot::Text { words, nth, offset } => text_blocks(doc, from, to)
            .iter()
            .filter(|block| block.words == *words)
            .nth(*nth)
            .map_or(to, |block| block.start + offset.min(&block.size)),
    }
}

struct TextBlock {
    /// Where the text starts.
    start: usize,
    size: usize,
    words: String,
}

/// Selected text can end at the very start of a line, which then holds none of it. This is where it ends
/// without that line.
fn without_next_line(doc: &DynamicNode, from: usize, to: usize) -> Option<usize> {
    let end = doc.resolve(to).ok()?;
    let mut depth = end.depth;
    if !end.parent().inline_content() || end.parent_offset > 0 || end.before(depth)? < from {
        return Some(to);
    }
    while depth > 1 && end.index(depth - 1) == 0 && end.before(depth - 1)? > from {
        depth -= 1;
    }
    end.before(depth)
}

fn text_blocks(doc: &DynamicNode, from: usize, to: usize) -> Vec<TextBlock> {
    let mut blocks = Vec::new();
    doc.nodes_between(
        from,
        to,
        &mut |node, pos, _, _| {
            if node.is_textblock() {
                blocks.push(TextBlock {
                    start: pos + 1,
                    size: node.content_size(),
                    words: node.text_content().replace(['\n', '\r'], ""),
                });
            }
            !node.is_textblock()
        },
        0,
    );
    blocks
}

/// Replaces the blocks that differ between the two documents, in one step.
fn replace_changed(transform: &mut Transform<Dyn>, new: &DynamicNode) -> Result<(), Error> {
    let old = transform.doc.clone();
    let (mut old, mut new) = (&old, new);
    let mut start = 0;
    let (before, after) = loop {
        let (was, is) = (children(old), children(new));
        let before = was.iter().zip(is).take_while(|(a, b)| a == b).count();
        let most = was.len().min(is.len()) - before;
        let after = was
            .iter()
            .rev()
            .zip(is.iter().rev())
            .take(most)
            .take_while(|(a, b)| a == b)
            .count();
        start += sizes(&was[..before]);
        let (changed, into) = (&was[before..was.len() - after], &is[before..is.len() - after]);
        match (changed, into) {
            ([], []) => return Ok(()),
            ([a], [b]) if a.same_markup(b) && !a.is_textblock() && !a.is_leaf() => {
                (old, new) = (a, b);
                start += 1;
            }
            _ => break (before, after),
        }
    };
    let (was, is) = (children(old), children(new));
    // Applying a step does not look inside the nodes it brings in.
    for node in &is[before..is.len() - after] {
        node.check().map_err(Error::Document)?;
    }
    let step = Step::Replace(ReplaceStep {
        span: Span {
            from: start,
            to: start + sizes(&was[before..was.len() - after]),
        },
        slice: Slice::new(Fragment::from(is[before..is.len() - after].to_vec()), 0, 0),
        structure: false,
    });
    steps::apply(transform, step)
}

/// Attributes that are not given get their default.
fn create(node_type: DynamicNodeType, attrs: &Value, content: Vec<DynamicNode>) -> DynamicNode {
    node_type.create(attrs.clone(), Some(&Fragment::from(content)), None)
}

fn children(node: &DynamicNode) -> &[DynamicNode] {
    node.content().map_or(&[], Fragment::children)
}

fn sizes(nodes: &[DynamicNode]) -> usize {
    nodes.iter().map(Node::node_size).sum()
}

fn with_children(node: &DynamicNode, children: Vec<DynamicNode>) -> DynamicNode {
    node.copy(|_| Fragment::from(children))
}

fn copy(node: &DynamicNode) -> DynamicNode {
    with_children(node, children(node).iter().map(copy).collect())
}

fn node_at<'a>(doc: &'a DynamicNode, path: &[usize]) -> &'a DynamicNode {
    path.iter().fold(doc, |node, &index| &children(node)[index])
}

/// The position where the content of the node at this path starts.
fn position_of(doc: &DynamicNode, path: &[usize]) -> usize {
    let mut node = doc;
    let mut pos = 0;
    for &index in path {
        pos += sizes(&children(node)[..index]) + 1;
        node = &children(node)[index];
    }
    pos
}

fn edit(node: &DynamicNode, path: &[usize], change: impl FnOnce(Vec<DynamicNode>) -> Vec<DynamicNode>) -> DynamicNode {
    let mut content = children(node).to_vec();
    match path.split_first() {
        Some((&index, rest)) => content[index] = edit(&content[index], rest, change),
        None => content = change(content),
    }
    with_children(node, content)
}

/// Finds this very node, not one that looks the same.
fn path_to(node: &DynamicNode, target: &DynamicNode) -> Option<Vec<usize>> {
    children(node).iter().enumerate().find_map(|(index, child)| {
        if child.is_same(target) {
            return Some(vec![index]);
        }
        let mut path = path_to(child, target)?;
        path.insert(0, index);
        Some(path)
    })
}

fn default_block(doc: &DynamicNode) -> DynamicNode {
    let content = doc.r#type().content_match();
    let types = (0..content.edge_count()).filter_map(|edge| content.edge(edge));
    let node_type = types
        .map(|(node_type, _)| node_type)
        .find(|node_type| node_type.is_textblock());
    node_type.map_or_else(
        || DynamicNode::text(" "),
        |node_type| create(node_type, &Value::Null, Vec::new()),
    )
}
