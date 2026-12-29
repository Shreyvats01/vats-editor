//! Undo history with the grouping rules of `prosemirror-history`: quick edits next to each other are
//! taken back together. Commands are not part of the typing around them.

use prosemirror::dynamic::DynamicNode;
use prosemirror::dynamic::types::Dyn;
use prosemirror::transform::Transform;

use crate::steps::{self, Step};
use crate::{BlockCommand, Change, Selection};

const MAX_EVENTS: usize = 100;
/// Old events are dropped in batches of this size, which is cheaper than one at a time.
const OVERFLOW: usize = 20;
const GROUP_DELAY_MS: f64 = 500.0;

struct Event {
    /// Steps that take the edits back, in the order the edits were made.
    inverted: Vec<Step>,
    /// The selection from before the edits.
    selection: Selection,
}

impl Event {
    fn new(selection: Selection) -> Self {
        Self {
            inverted: Vec::new(),
            selection,
        }
    }

    fn add(&mut self, transform: &Transform<Dyn>) {
        for (step, doc) in transform.steps.iter().zip(&transform.docs) {
            for inverted in steps::invert(step, doc).into_iter().rev() {
                self.push(inverted);
            }
        }
    }

    fn push(&mut self, step: Step) {
        // Typing a word becomes a single step this way, instead of one per letter.
        if let Some(merged) = self.inverted.last().and_then(|last| step.merge(last)) {
            self.inverted.pop();
            self.inverted.push(merged);
        } else {
            self.inverted.push(step);
        }
    }
}

/// Where an edit comes from. Only edits of the same kind are taken back together.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Source {
    Page,
    /// Holding down the key that moves a block counts as one move.
    Blocks(BlockCommand),
    /// Every other command is a step of its own.
    Command,
}

struct LastEdit {
    source: Source,
    time: f64,
    ranges: Vec<(usize, usize)>,
}

#[derive(Default)]
pub struct History {
    done: Vec<Event>,
    undone: Vec<Event>,
    last: Option<LastEdit>,
    /// Whether the last change was an undo, which can be redone.
    after_undo: bool,
}

impl History {
    pub fn record(&mut self, transform: &Transform<Dyn>, before: Selection, time: f64, source: Source) {
        let continues = source != Source::Command
            && self.last.as_ref().is_some_and(|last| {
                last.source == source && last.time >= time - GROUP_DELAY_MS && touches(transform, &last.ranges)
            });
        if !continues {
            self.done.push(Event::new(before));
            let excess = self.done.len().saturating_sub(MAX_EVENTS);
            if excess > OVERFLOW {
                self.done.drain(..excess);
            }
        }
        if let Some(event) = self.done.last_mut() {
            event.add(transform);
        }
        self.undone.clear();
        self.after_undo = false;
        self.last = Some(LastEdit {
            source,
            time,
            ranges: changed_ranges(transform),
        });
    }

    /// Adds steps to the last change, whichever way it went.
    pub fn amend(&mut self, transform: &Transform<Dyn>) {
        let events = if self.after_undo {
            &mut self.undone
        } else {
            &mut self.done
        };
        if let Some(event) = events.last_mut() {
            event.add(transform);
        }
    }

    pub fn undo(&mut self, doc: &mut DynamicNode, current: Selection) -> Option<Change> {
        let change = move_event(&mut self.done, &mut self.undone, doc, current)?;
        self.last = None;
        self.after_undo = true;
        Some(change)
    }

    pub fn redo(&mut self, doc: &mut DynamicNode, current: Selection) -> Option<Change> {
        let change = move_event(&mut self.undone, &mut self.done, doc, current)?;
        self.last = None;
        self.after_undo = false;
        Some(change)
    }
}

/// Applies the newest event of one list to the document, and adds its inverse to the other list.
fn move_event(from: &mut Vec<Event>, to: &mut Vec<Event>, doc: &mut DynamicNode, current: Selection) -> Option<Change> {
    let event = from.pop()?;
    let mut transform = Transform::new(doc.clone());
    for step in event.inverted.into_iter().rev() {
        // Every edit goes through the history, so an inverted step always fits. If one ever does not,
        // dropping the event is better than applying half of it.
        steps::apply(&mut transform, step).ok()?;
    }
    let mut opposite = Event::new(near_change(&transform, current));
    opposite.add(&transform);
    to.push(opposite);
    *doc = transform.doc;
    Some(Change {
        steps: transform.steps,
        selection: Some(event.selection),
    })
}

/// The selection to return to. If the reader has moved away from the change, that is the change itself.
fn near_change(transform: &Transform<Dyn>, current: Selection) -> Selection {
    match steps::first_change(transform) {
        Some(change)
            if current.anchor.min(current.head) > change.to || current.anchor.max(current.head) < change.from =>
        {
            Selection {
                anchor: change.to,
                head: change.to,
            }
        }
        _ => current,
    }
}

/// The ranges changed by the last step that changed any positions.
fn changed_ranges(transform: &Transform<Dyn>) -> Vec<(usize, usize)> {
    let mut ranges = Vec::new();
    for map in transform.mapping.maps.iter().rev() {
        map.for_each(|_, _, from, to| ranges.push((from, to)));
        if !ranges.is_empty() {
            break;
        }
    }
    ranges
}

fn touches(transform: &Transform<Dyn>, ranges: &[(usize, usize)]) -> bool {
    let mut touches = false;
    if let Some(map) = transform.mapping.maps.first() {
        map.for_each(|start, end, _, _| {
            touches |= ranges.iter().any(|&(from, to)| start <= to && end >= from);
        });
    }
    touches
}
