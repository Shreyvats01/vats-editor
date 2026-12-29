//! Browser bindings for the converters. A file of its own, which is only loaded when somebody imports,
//! exports or pastes. Documents cross the border as JSON text.

use vats_convert::{Error, Node};
use wasm_bindgen::prelude::*;

fn to_js(error: Error) -> JsError {
    JsError::new(&error.to_string())
}

fn to_json(doc: &Node) -> Result<String, JsError> {
    serde_json::to_string(doc).map_err(|error| to_js(error.into()))
}

#[wasm_bindgen(js_name = htmlToDoc)]
pub fn html_to_doc(html: &str) -> Result<String, JsError> {
    to_json(&vats_convert::html_to_doc(html))
}

#[wasm_bindgen(js_name = markdownToDoc)]
pub fn markdown_to_doc(markdown: &str) -> Result<String, JsError> {
    to_json(&vats_convert::markdown_to_doc(markdown))
}

#[wasm_bindgen(js_name = docToHtml)]
pub fn doc_to_html(doc: &str) -> Result<String, JsError> {
    vats_convert::doc_to_html(doc).map_err(to_js)
}

#[wasm_bindgen(js_name = docToMarkdown)]
pub fn doc_to_markdown(doc: &str) -> Result<String, JsError> {
    vats_convert::doc_to_markdown(doc).map_err(to_js)
}
