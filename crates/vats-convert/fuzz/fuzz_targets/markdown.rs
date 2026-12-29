#![no_main]

use vats_convert::{Node, doc_to_markdown, markdown_to_doc};

fn trip(doc: &Node) -> Node {
    markdown_to_doc(&doc_to_markdown(&serde_json::to_string(doc).unwrap()).unwrap())
}

libfuzzer_sys::fuzz_target!(|markdown: &str| {
    // The first trip drops what Markdown cannot say. From then on, nothing may change.
    let doc = trip(&markdown_to_doc(markdown));
    assert_eq!(doc, trip(&doc));
});
