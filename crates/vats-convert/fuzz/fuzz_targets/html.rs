#![no_main]

use vats_convert::{doc_to_html, doc_to_markdown, html_to_doc};

libfuzzer_sys::fuzz_target!(|html: &str| {
    let doc = html_to_doc(html);
    let json = serde_json::to_string(&doc).unwrap();
    doc_to_markdown(&json).unwrap();
    let html = doc_to_html(&json).unwrap();
    assert_eq!(doc, html_to_doc(&html), "changed by {html}");
});
