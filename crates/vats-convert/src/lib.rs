//! Turns Vats Editor documents into Markdown and HTML, and back.
//!
//! Documents are the JSON that the editor saves. Whatever comes in, the result fits the schema of the
//! editor and holds no scripts, styles or unsafe addresses.

mod document;
mod html_in;
mod html_out;
mod inline;
mod markdown_in;
mod markdown_out;
mod parser;

pub use document::{Mark, Node};

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("invalid document: {0}")]
    Document(#[from] serde_json::Error),
    #[error("the document is nested too deeply")]
    TooDeep,
}

pub fn html_to_doc(html: &str) -> Node {
    html_in::read(html, html_in::Source::Html)
}

pub fn markdown_to_doc(markdown: &str) -> Node {
    markdown_in::read(markdown)
}

/// `doc` is a document as JSON.
pub fn doc_to_html(doc: &str) -> Result<String, Error> {
    Ok(html_out::write(&document::parse(doc)?))
}

pub fn doc_to_markdown(doc: &str) -> Result<String, Error> {
    Ok(markdown_out::write(&document::parse(doc)?))
}
