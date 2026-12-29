#![no_main]

use vats_convert::{doc_to_html, doc_to_markdown};

// Whatever was saved must not break the writers.
libfuzzer_sys::fuzz_target!(|json: &str| {
    let _ = doc_to_html(json);
    let _ = doc_to_markdown(json);
});
