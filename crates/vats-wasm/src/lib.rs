//! Browser bindings for the engine. Documents and steps cross the border as JSON text, once per edit.

use vats_core::{Change, Error, Query, Selection, Session};
use wasm_bindgen::prelude::*;

fn to_js(error: Error) -> JsError {
    JsError::new(&error.to_string())
}

fn change_json(change: Option<Change>) -> Result<Option<String>, JsError> {
    change
        .map(|change| serde_json::to_string(&change))
        .transpose()
        .map_err(|error| to_js(error.into()))
}

#[wasm_bindgen]
pub struct Engine(Session);

#[wasm_bindgen]
impl Engine {
    #[wasm_bindgen(constructor)]
    pub fn new(schema: &str, doc: &str) -> Result<Engine, JsError> {
        Session::new(schema, doc).map(Engine).map_err(to_js)
    }

    pub fn reset(&mut self, doc: &str) -> Result<(), JsError> {
        self.0.reset(doc).map_err(to_js)
    }

    #[wasm_bindgen(js_name = docJson)]
    pub fn doc_json(&self) -> Result<String, JsError> {
        self.0.doc_json().map_err(to_js)
    }

    #[wasm_bindgen(getter)]
    pub fn size(&self) -> usize {
        self.0.size()
    }

    pub fn apply(&mut self, steps: &str, anchor: usize, head: usize, time: f64, alone: bool) -> Result<(), JsError> {
        self.0
            .apply(steps, Selection { anchor, head }, time, alone)
            .map_err(to_js)
    }

    pub fn amend(&mut self, steps: &str) -> Result<(), JsError> {
        self.0.amend(steps).map_err(to_js)
    }

    #[wasm_bindgen(js_name = toggleMark)]
    pub fn toggle_mark(
        &mut self,
        anchor: usize,
        head: usize,
        mark: &str,
        time: f64,
    ) -> Result<Option<String>, JsError> {
        let change = self.0.toggle_mark(Selection { anchor, head }, mark, time);
        change_json(change.map_err(to_js)?)
    }

    #[wasm_bindgen(js_name = setBlockType)]
    pub fn set_block_type(
        &mut self,
        anchor: usize,
        head: usize,
        name: &str,
        attrs: &str,
        time: f64,
    ) -> Result<Option<String>, JsError> {
        let attrs = serde_json::from_str(attrs).map_err(|error| to_js(error.into()))?;
        let change = self.0.set_block_type(Selection { anchor, head }, name, attrs, time);
        change_json(change.map_err(to_js)?)
    }

    /// Where the text is, as pairs of a start and an end.
    pub fn find(&self, text: String, match_case: bool, whole_word: bool) -> Vec<u32> {
        let query = Query {
            text,
            match_case,
            whole_word,
        };
        let matches = self.0.find(&query).into_iter();
        // Positions in a document that fits in the memory of a browser also fit in 32 bits.
        matches.flat_map(|found| [found.from as u32, found.to as u32]).collect()
    }

    #[expect(
        clippy::too_many_arguments,
        reason = "JavaScript calls this, and objects are slower to pass"
    )]
    #[wasm_bindgen(js_name = replaceAll)]
    pub fn replace_all(
        &mut self,
        text: String,
        match_case: bool,
        whole_word: bool,
        replacement: &str,
        anchor: usize,
        head: usize,
        time: f64,
    ) -> Result<Option<String>, JsError> {
        let query = Query {
            text,
            match_case,
            whole_word,
        };
        let change = self
            .0
            .replace_all(&query, replacement, Selection { anchor, head }, time);
        change_json(change.map_err(to_js)?)
    }

    /// `command` is `moveUp`, `moveDown`, `duplicate`, `delete`, `nest` or `unnest`.
    #[wasm_bindgen(js_name = editBlocks)]
    pub fn edit_blocks(
        &mut self,
        anchor: usize,
        head: usize,
        command: &str,
        time: f64,
    ) -> Result<Option<String>, JsError> {
        let command = serde_json::from_value(command.into()).map_err(|error| to_js(error.into()))?;
        let change = self.0.edit_blocks(Selection { anchor, head }, command, time);
        change_json(change.map_err(to_js)?)
    }

    #[wasm_bindgen(js_name = moveBlocks)]
    pub fn move_blocks(
        &mut self,
        anchor: usize,
        head: usize,
        target: usize,
        time: f64,
    ) -> Result<Option<String>, JsError> {
        let change = self.0.move_blocks(Selection { anchor, head }, target, time);
        change_json(change.map_err(to_js)?)
    }

    #[wasm_bindgen(js_name = turnInto)]
    pub fn turn_into(
        &mut self,
        anchor: usize,
        head: usize,
        name: &str,
        attrs: &str,
        time: f64,
    ) -> Result<Option<String>, JsError> {
        let attrs = serde_json::from_str(attrs).map_err(|error| to_js(error.into()))?;
        let change = self.0.turn_into(Selection { anchor, head }, name, &attrs, time);
        change_json(change.map_err(to_js)?)
    }

    pub fn undo(&mut self, anchor: usize, head: usize) -> Result<Option<String>, JsError> {
        change_json(self.0.undo(Selection { anchor, head }))
    }

    pub fn redo(&mut self, anchor: usize, head: usize) -> Result<Option<String>, JsError> {
        change_json(self.0.redo(Selection { anchor, head }))
    }
}
