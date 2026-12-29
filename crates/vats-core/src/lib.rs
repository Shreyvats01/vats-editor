//! The document engine of Vats Editor.
//!
//! A [`Session`] holds one document. The browser sends it the steps of every edit, and it answers
//! commands and undo with steps for the browser to apply. Positions are ProseMirror positions, which
//! count UTF-16 code units.

mod blocks;
mod commands;
mod history;
mod search;
mod steps;

use std::sync::Arc;

use prosemirror::dynamic::types::Dyn;
use prosemirror::dynamic::{DynamicNode, DynamicSchema};
use prosemirror::model::{Node, NodeType};
use prosemirror::transform::Transform;
use serde::{Deserialize, Serialize};

pub use blocks::BlockCommand;
use blocks::{Editor, Roles};
use history::{History, Source};
pub use search::{Match, Query};
use steps::{Defaults, Step};

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("invalid JSON: {0}")]
    Json(#[from] serde_json::Error),
    #[error("invalid schema: {0}")]
    Schema(String),
    #[error("invalid document: {0}")]
    Document(String),
    #[error("the step does not fit the document: {0}")]
    Step(String),
    #[error("the schema has no such block: {0}")]
    UnknownType(String),
    #[error("the content is nested too deeply")]
    TooDeep,
    #[error("the selection is outside the document")]
    Selection,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Selection {
    pub anchor: usize,
    pub head: usize,
}

/// Steps the browser has to apply to its own copy of the document.
#[derive(Debug, Serialize)]
pub struct Change {
    pub steps: Vec<Step>,
    /// Where the selection belongs afterwards. Left out when it simply moves along with the text.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub selection: Option<Selection>,
}

pub struct Session {
    schema: Arc<DynamicSchema>,
    defaults: Defaults,
    roles: Roles,
    doc: DynamicNode,
    history: History,
}

impl Session {
    pub fn new(schema: &str, doc: &str) -> Result<Self, Error> {
        let spec = steps::parse_json(schema)?;
        let schema = DynamicSchema::from_json(&spec).map_err(|error| Error::Schema(error.to_string()))?;
        let defaults = Defaults::new(&spec);
        let roles = Roles::new(&spec, &schema);
        let doc = parse_document(&schema, &defaults, doc)?;
        Ok(Self {
            schema: Arc::new(schema),
            defaults,
            roles,
            doc,
            history: History::default(),
        })
    }

    /// Replaces the document and forgets the history.
    pub fn reset(&mut self, doc: &str) -> Result<(), Error> {
        self.doc = parse_document(&self.schema, &self.defaults, doc)?;
        self.history = History::default();
        Ok(())
    }

    pub fn doc_json(&self) -> Result<String, Error> {
        let json = self.schema.with_types(|| self.doc.to_json(false));
        Ok(serde_json::to_string(&json)?)
    }

    /// Size of the document content. A cheap check that two copies still agree.
    pub fn size(&self) -> usize {
        self.schema.with_types(|| self.doc.content_size())
    }

    /// Applies an edit made in the browser. Either all steps apply or none do.
    ///
    /// `before` is the selection before the edit, and `time` is in milliseconds. Undo takes quick edits
    /// back together, except for one that is `alone`, such as a click on a button.
    pub fn apply(&mut self, steps: &str, before: Selection, time: f64, alone: bool) -> Result<(), Error> {
        let source = if alone { Source::Command } else { Source::Page };
        let schema = Arc::clone(&self.schema);
        schema.with_types(|| {
            let steps = steps::parse(steps, &self.defaults)?;
            self.edit(before, time, source, |transform| {
                steps.into_iter().try_for_each(|step| steps::apply(transform, step))?;
                Ok(None)
            })
        })?;
        Ok(())
    }

    /// Applies steps that follow from the last change, such as ids for the blocks it brought in. They
    /// are undone together with that change.
    pub fn amend(&mut self, steps: &str) -> Result<(), Error> {
        let schema = Arc::clone(&self.schema);
        schema.with_types(|| {
            let mut transform = Transform::new(self.doc.clone());
            for step in steps::parse(steps, &self.defaults)? {
                steps::apply(&mut transform, step)?;
            }
            self.history.amend(&transform);
            self.doc = transform.doc;
            Ok(())
        })
    }

    /// Adds the mark to the range, or removes that type of mark when any of the range has it.
    pub fn toggle_mark(&mut self, range: Selection, mark: &str, time: f64) -> Result<Option<Change>, Error> {
        let mark = steps::parse_mark(&self.schema, &self.defaults, mark)?;
        self.edit(range, time, Source::Command, |transform| {
            commands::toggle_mark(transform, range, &mark).map(|()| None)
        })
    }

    /// Turns every text block in the range into the given type.
    pub fn set_block_type(
        &mut self,
        range: Selection,
        name: &str,
        attrs: serde_json::Value,
        time: f64,
    ) -> Result<Option<Change>, Error> {
        let node_type = self
            .schema
            .node_type(name)
            .filter(|node_type| self.schema.with_types(|| node_type.is_textblock()))
            .ok_or_else(|| Error::UnknownType(name.to_owned()))?;
        self.edit(range, time, Source::Command, |transform| {
            commands::set_block_type(transform, range, node_type, &attrs).map(|()| None)
        })
    }

    pub fn find(&self, query: &Query) -> Vec<Match> {
        self.schema.with_types(|| query.find(&self.doc))
    }

    /// Replaces every match in one step of the history.
    pub fn replace_all(
        &mut self,
        query: &Query,
        replacement: &str,
        selection: Selection,
        time: f64,
    ) -> Result<Option<Change>, Error> {
        self.edit(selection, time, Source::Command, |transform| {
            search::replace_all(transform, query, replacement).map(|()| None)
        })
    }

    /// Runs a command on the blocks that the selection touches.
    pub fn edit_blocks(
        &mut self,
        selection: Selection,
        command: BlockCommand,
        time: f64,
    ) -> Result<Option<Change>, Error> {
        self.edit_with(selection, time, Source::Blocks(command), |editor, transform| {
            editor.run(transform, selection, command)
        })
    }

    /// Moves the blocks that the selection touches to a position between other blocks.
    pub fn move_blocks(&mut self, selection: Selection, target: usize, time: f64) -> Result<Option<Change>, Error> {
        self.edit_with(selection, time, Source::Command, |editor, transform| {
            editor.move_to(transform, selection, target)
        })
    }

    /// Turns the blocks that the selection touches into another type of text, a list or a quote.
    pub fn turn_into(
        &mut self,
        selection: Selection,
        name: &str,
        attrs: &serde_json::Value,
        time: f64,
    ) -> Result<Option<Change>, Error> {
        let node_type = self
            .schema
            .node_type(name)
            .ok_or_else(|| Error::UnknownType(name.to_owned()))?;
        self.edit_with(selection, time, Source::Command, |editor, transform| {
            editor.turn_into(transform, selection, node_type, attrs)
        })
    }

    /// Takes back the last group of edits. `current` is restored if the edit is redone.
    pub fn undo(&mut self, current: Selection) -> Option<Change> {
        let schema = Arc::clone(&self.schema);
        schema.with_types(|| self.history.undo(&mut self.doc, current))
    }

    pub fn redo(&mut self, current: Selection) -> Option<Change> {
        let schema = Arc::clone(&self.schema);
        schema.with_types(|| self.history.redo(&mut self.doc, current))
    }

    fn edit_with(
        &mut self,
        before: Selection,
        time: f64,
        source: Source,
        run: impl FnOnce(&Editor, &mut Transform<Dyn>) -> Result<Option<Selection>, Error>,
    ) -> Result<Option<Change>, Error> {
        let roles = std::mem::take(&mut self.roles);
        let root = self.doc.r#type();
        let result = self.edit(before, time, source, |transform| {
            run(&Editor { roles: &roles, root }, transform)
        });
        self.roles = roles;
        result
    }

    /// `run` changes the document, and answers with the selection if that has to move.
    fn edit(
        &mut self,
        before: Selection,
        time: f64,
        source: Source,
        run: impl FnOnce(&mut Transform<Dyn>) -> Result<Option<Selection>, Error>,
    ) -> Result<Option<Change>, Error> {
        let schema = Arc::clone(&self.schema);
        schema.with_types(|| {
            // A range outside the document would only fail halfway through a command.
            if before.anchor.max(before.head) > self.doc.content_size() {
                return Err(Error::Selection);
            }
            let mut transform = Transform::new(self.doc.clone());
            let selection = run(&mut transform)?;
            if !transform.doc_changed() {
                return Ok(None);
            }
            self.history.record(&transform, before, time, source);
            self.doc = transform.doc;
            Ok(Some(Change {
                steps: transform.steps,
                selection,
            }))
        })
    }
}

fn parse_document(schema: &DynamicSchema, defaults: &Defaults, doc: &str) -> Result<DynamicNode, Error> {
    let mut json = steps::parse_json(doc)?;
    defaults.fill_node(&mut json);
    let doc = schema
        .node_from_json(&json)
        .map_err(|error| Error::Document(error.to_string()))?;
    schema.with_types(|| doc.check()).map_err(Error::Document)?;
    Ok(doc)
}
