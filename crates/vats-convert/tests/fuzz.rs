//! Throws random and damaged input at the readers. Whatever comes in, the result has to fit the schema,
//! hold nothing dangerous, and stay the same when it is written and read again.
//!
//! `RUNS=100000 FIRST=1 cargo test -p vats-convert --release --test fuzz` tries more of it.

use vats_convert::{Node, doc_to_html, doc_to_markdown, html_to_doc, markdown_to_doc};
use vats_core::Session;

const SCHEMA: &str = include_str!("../../vats-core/tests/support/schema.json");

const HTML: &[&str] = &[
    "<p>",
    "</p>",
    "<div>",
    "</div>",
    "<span>",
    "</span>",
    "<b>",
    "</b>",
    "<strong>",
    "<i>",
    "</i>",
    "<em>",
    "<u>",
    "<s>",
    "</s>",
    "<code>",
    "</code>",
    "<pre>",
    "</pre>",
    "<pre><code class='language-x y'>",
    "<h1>",
    "</h1>",
    "<h7>",
    "<ul>",
    "</ul>",
    "<ol start=3>",
    "<ol start=-1 type=a>",
    "</ol>",
    "<li>",
    "</li>",
    "<ul data-type=taskList>",
    "<li data-type=taskItem data-checked=true>",
    "<li role=checkbox aria-checked=true>",
    "<li data-aria-level=2>",
    "<input type=checkbox checked>",
    "<blockquote>",
    "</blockquote>",
    "<br>",
    "<hr>",
    "<img src=a.png alt='*'>",
    "<img src='javascript:x'>",
    "<a href='https://a.b/(c'>",
    "<a href='java&#9;script:x'>",
    "</a>",
    "<table>",
    "<tr>",
    "<td>",
    "</td>",
    "</table>",
    "<script>",
    "</script>",
    "<style>",
    "</style>",
    "<!--",
    "-->",
    "<!-- notionvc: 1 -->",
    "<math>",
    "</math>",
    "<annotation encoding='application/x-tex'>",
    "<span class=math>",
    "<template>",
    "<svg>",
    "</svg>",
    "<title>",
    "<textarea>",
    "<p class=MsoTitle>",
    "<p style='mso-list:l0 level2 lfo1'>",
    "<span style='mso-list:Ignore'>1.</span>",
    "<span style='font-weight:700'>",
    "<b style='font-weight:normal'>",
    "<span style='white-space:pre'>",
    "<span style='color:red'>",
    "<mark data-color='url(x)'>",
    "<mark>",
    "</mark>",
    "<div data-youtube-video data-src='https://a.b'>",
    "<div data-twitter data-src='javascript:x'>",
    "<iframe src='https://www.youtube.com/embed/a?start=5'>",
    "<div style='white-space:pre;font-family:mono'>",
    "&nbsp;",
    "&amp;",
    "&lt;",
    "&#0;",
    "&#xd800;",
    "<",
    ">",
    "\"",
    "=",
    "<p",
    "<o:p>",
    "\u{fdd0}",
    "\0",
    "[ ] ",
];
const MARKDOWN: &[&str] = &[
    "*",
    "**",
    "_",
    "__",
    "~~",
    "~",
    "`",
    "``",
    "```",
    "```x theme=y\n",
    "~~~\n",
    "#",
    "# ",
    "###### ",
    "- ",
    "* ",
    "+ ",
    "1. ",
    "2) ",
    "999999999. ",
    "> ",
    ">",
    "[",
    "]",
    "(",
    ")",
    "![",
    "](",
    "](a.png \"t\")",
    "](<a b>)",
    "[x]: y\n",
    "[ ] ",
    "[x] ",
    "|",
    "| a | b |\n",
    "|---|---|\n",
    "---\n",
    "***\n",
    "===\n",
    "$",
    "$$",
    "$x$",
    "\\",
    "\\\n",
    "  \n",
    "\n",
    "\n\n",
    "\n\n",
    "\n  ",
    "\n   ",
    "\n    ",
    "\t",
    " ",
    "  ",
    "https://a.b/c_d",
    "<https://a.b>",
    "http",
    "://",
    "&copy;",
    "&",
    "<b>",
    "</b>",
    "<div>\n",
    "</div>\n",
    "<!--",
    "-->",
    "<p>",
    "a@b.c",
    "\u{a0}",
    "\r\n",
    "\r",
];
const TEXT: &[&str] = &[
    "a",
    "word",
    " ",
    "two words",
    "\n",
    "é",
    "😀",
    "\u{200b}",
    "\u{2028}",
    ".",
    ",",
    "1",
    "-",
    "x",
];
const SAMPLES: &[&str] = &[
    include_str!("reading.rs"),
    include_str!("../src/html_out.rs"),
    include_str!("../../../README.md"),
];

/// The same numbers every time, so that a failure can be repeated.
struct Random(u64);

impl Random {
    fn below(&mut self, limit: usize) -> usize {
        self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut mixed = self.0;
        mixed = (mixed ^ (mixed >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        mixed = (mixed ^ (mixed >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        ((mixed ^ (mixed >> 31)) % limit as u64) as usize
    }

    fn pick<'a>(&mut self, from: &[&'a str]) -> &'a str {
        from[self.below(from.len())]
    }

    fn input(&mut self) -> String {
        let mut input = String::new();
        // Part of a real file, or nothing.
        if self.below(3) == 0 {
            let lines: Vec<&str> = self.pick(SAMPLES).lines().collect();
            let from = self.below(lines.len());
            let count = self.below(12);
            input = lines[from..].iter().take(count).copied().collect::<Vec<_>>().join("\n");
        }
        let (html, markdown) = (self.below(4), self.below(4));
        for _ in 0..self.below(30) {
            let part = match self.below(4 + html + markdown) {
                0..4 => self.pick(TEXT),
                kind if kind < 4 + html => self.pick(HTML),
                _ => self.pick(MARKDOWN),
            };
            let places: Vec<usize> = input.char_indices().map(|(at, _)| at).chain([input.len()]).collect();
            // Mostly at the end, so that parts belong together.
            let at = if self.below(4) == 0 {
                places[self.below(places.len())]
            } else {
                input.len()
            };
            input.insert_str(at, part);
        }
        input
    }
}

fn to_json(doc: &Node) -> String {
    serde_json::to_string(doc).unwrap()
}

fn fits_schema(doc: &Node) -> Result<(), String> {
    Session::new(SCHEMA, &to_json(doc))
        .map(drop)
        .map_err(|error| error.to_string())
}

/// Everything that has to hold for one input. Returns the documents that came out of it.
fn check(input: &str) -> Vec<Node> {
    let mut found = Vec::new();
    for doc in [html_to_doc(input), markdown_to_doc(input)] {
        let json = to_json(&doc);
        let lower = json.to_lowercase();
        for danger in ["\"href\":\"javascript:", "\"src\":\"javascript:"] {
            assert!(!lower.contains(danger), "{json}");
        }
        let html = doc_to_html(&json).unwrap();
        assert_eq!(json, to_json(&html_to_doc(&html)), "\n--- through HTML\n{html}\n");

        let markdown = doc_to_markdown(&json).unwrap();
        let once = markdown_to_doc(&markdown);
        // Markdown cannot say everything, but what it says has to stay.
        let second = doc_to_markdown(&to_json(&once)).unwrap();
        let twice = markdown_to_doc(&second);
        assert_eq!(
            to_json(&once),
            to_json(&twice),
            "\n--- through Markdown\n{markdown}\n--- and again\n{second}\n"
        );
        assert_eq!(words(&doc), words(&once), "\n--- lost in Markdown\n{markdown}\n");
        found.extend([doc, once]);
    }
    found
}

#[test]
fn nothing_breaks_the_readers() {
    let number = |name: &str, or: u64| std::env::var(name).map_or(or, |value| value.parse().unwrap());
    let (first, runs) = (number("FIRST", 1), number("RUNS", 2000));
    let input = |seed: u64| Random(seed.wrapping_mul(0x2545_f491_4f6c_dd1d)).input();
    let seeds: Vec<u64> = (first..first + runs).collect();
    // Checking against the schema takes longest, so that happens to many at once.
    for seeds in seeds.chunks(200) {
        let mut all = Node::new("doc", vec![]);
        for &seed in seeds {
            let found = std::panic::catch_unwind(|| check(&input(seed)));
            let found = found.unwrap_or_else(|_| panic!("seed {seed}: {:?}", input(seed)));
            all.content.extend(found.into_iter().flat_map(|doc| doc.content));
        }
        if let Err(error) = fits_schema(&all) {
            let bad = seeds
                .iter()
                .find(|seed| check(&input(**seed)).iter().any(|doc| fits_schema(doc).is_err()));
            panic!("{error}, for {:?}", bad.map(|seed| (seed, input(*seed))));
        }
    }
}

/// All letters and digits of the text in a document.
fn words(doc: &Node) -> String {
    let text = doc.text.iter().flat_map(|text| text.chars());
    let own: String = text.filter(|char| char.is_alphanumeric()).collect();
    own + &doc.content.iter().map(words).collect::<String>()
}
