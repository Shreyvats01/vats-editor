//! What HTML and Markdown turn into. Results are shown as Markdown, which is easier to read than JSON.

use vats_convert::{Node, doc_to_html, doc_to_markdown, html_to_doc, markdown_to_doc};
use vats_core::Session;

const SCHEMA: &str = include_str!("../../vats-core/tests/support/schema.json");

fn json(doc: &Node) -> String {
    let json = serde_json::to_string(doc).unwrap();
    if let Err(error) = Session::new(SCHEMA, &json) {
        panic!("{error}, for {json}");
    }
    json
}
#[track_caller]
fn html(html: &str, expected: &str) {
    check(&html_to_doc(html), expected);
}
#[track_caller]
fn markdown(markdown: &str, expected: &str) {
    check(&markdown_to_doc(markdown), expected);
}
#[track_caller]
fn check(doc: &Node, expected: &str) {
    let actual = doc_to_markdown(&json(doc)).unwrap();
    let lines: Vec<&str> = expected.lines().skip_while(|line| line.trim().is_empty()).collect();
    let used = lines.iter().filter(|line| !line.trim().is_empty());
    let margin = used
        .map(|line| line.len() - line.trim_start().len())
        .min()
        .unwrap_or_default();
    let expected: Vec<&str> = lines
        .iter()
        .map(|line| line.get(margin..).unwrap_or_default())
        .collect();
    let expected = expected.join("\n");
    assert_eq!(
        actual.trim_end(),
        expected.trim_end(),
        "\n--- got\n{actual}\n--- expected\n{expected}"
    );
}

#[test]
fn reads_ordinary_html() {
    html(
        "<h1>Title</h1>\n<p>Some <b>bold</b>, <i>italic</i> and <a href='https://a.b/c'>linked</a>\n   text.</p>
         <ul><li>one<ol><li>inner</li></ol></li><li>two</li></ul><hr><blockquote><p>said</p></blockquote>
         <pre><code class='language-ts'>const a = 1;\n\nb();\n</code></pre><img src='a.png' alt='A cat'>",
        "
        # Title

        Some **bold**, *italic* and [linked](https://a.b/c) text.

        - one
          1. inner
        - two

        ---

        > said

        ```ts
        const a = 1;

        b();
        ```

        ![A cat](a.png)",
    );
}

#[test]
fn keeps_text_that_has_no_block_of_its_own() {
    html(
        "just <em>text</em><div>and<div>more</div></div>",
        "just *text*\n\nand\n\nmore",
    );
    html("<p>before <img src='a.png'> after</p>", "before\n\n![](a.png)\n\nafter");
    html(
        "<details><summary>Question</summary>Answer</details>",
        "Question\n\nAnswer",
    );
    html("<unknown-tag><p>one</p>two</unknown-tag>", "one\n\ntwo");
    html("", "");
}

#[test]
fn never_lets_anything_dangerous_through() {
    let doc = html_to_doc(
        "<script>alert(1)</script><style>p{}</style><p onclick='alert(1)' style='position:fixed'>text
         <a href='java\nscript:alert(1)'>link</a> <a href=' JAVASCRIPT:alert(1)'>two</a>
         <a href='vbscript:x'>three</a> <a href='data:text/html,x'>four</a></p>
         <img src='javascript:alert(1)'><img src='x.png' onerror='alert(1)'><svg onload='alert(1)'><text>svg</text></svg>
         <iframe src='https://evil.example'></iframe><object data='x'></object><img src='data:text/html;base64,x'>
         <span style='color:red;background:url(https://evil.example)'>red</span>",
    );
    let json = json(&doc);
    for word in ["alert", "script", "onclick", "position", "evil", "data:", "svg"] {
        assert!(!json.contains(word), "{word} in {json}");
    }
    check(&doc, "text link two three four\n\n![](x.png)\n\nred");
}

#[test]
fn reads_colors_that_somebody_chose() {
    html(
        "<p><span style='color:#f00'>a</span><mark data-color=' red '>b</mark><span style='color:black'>c</span>
         <span style='color:#f00;font-size:9px'>d</span></p>",
        "<span data-color=\"#f00\" style=\"color: #f00\">a</span>\
         <mark data-color=\"red\" style=\"background-color: red\">b</mark>c d",
    );
}

#[test]
fn documents_cannot_smuggle_anything_into_exports() {
    let doc = r#"{"type":"doc","content":[
        {"type":"paragraph","content":[
            {"type":"text","text":"<img src=x onerror=alert(1)>","marks":[
                {"type":"link","attrs":{"href":"javascript:alert(1)"}},
                {"type":"textStyle","attrs":{"color":"red;background:url(//evil.example)"}},
                {"type":"highlight","attrs":{"color":"\"><script>"}}]}]},
        {"type":"codeBlock","attrs":{"language":"\"><script>"},"content":[{"type":"text","text":"</pre><script>"}]},
        {"type":"image","attrs":{"src":"javascript:alert(1)","alt":"\"><script>"}},
        {"type":"youtube","attrs":{"src":"javascript:alert(1)"}},
        {"type":"unknown","content":[{"type":"text","text":"kept"}]}]}"#;
    // Markdown shows code as it is, so what counts is the page it turns into.
    let markdown = json(&markdown_to_doc(&doc_to_markdown(doc).unwrap()));
    for output in [doc_to_html(doc).unwrap(), doc_to_html(&markdown).unwrap()] {
        for word in [
            "<script",
            "<img src=x",
            "href=\"javascript",
            "src=\"javascript",
            "background:url",
        ] {
            assert!(!output.contains(word), "{word} in {output}");
        }
        assert!(output.contains("kept"));
    }
}

#[test]
fn reads_spaces_as_a_browser_shows_them() {
    html("<p>  a \n  b&nbsp;&nbsp; c  </p>", "a b&nbsp;&nbsp; c");
    html("<p>10&nbsp;km</p>", "10&nbsp;km");
    html(
        "<p>one<br>two<br></p><p><br></p><p>three</p>",
        "one\\\ntwo\n\n&nbsp;\n\nthree",
    );
    html("<p>a</p><p></p><p>b</p>", "a\n\nb");
    html("<span style='white-space: pre-wrap'>a  b\nc</span>", "a&nbsp; b\\\nc");
}

#[test]
fn reads_tasks_however_they_are_written() {
    let expected = "- [x] done\n- [ ] open";
    html(
        "<ul><li><input type=checkbox checked>done</li><li><label><input type=checkbox> open</label></li></ul>",
        expected,
    );
    html(
        "<ul data-type=taskList><li data-type=taskItem data-checked=true><label><input type=checkbox checked></label>
         <div><p>done</p></div></li><li data-type=taskItem data-checked=false><div><p>open</p></div></li></ul>",
        expected,
    );
    markdown("- [x] done\n- [ ] open", expected);
    // Mixed with ordinary items, they become lists of their own.
    html(
        "<ul><li>item</li><li><input type=checkbox>task</li></ul>",
        "- item\n\n* [ ] task",
    );
}

#[test]
fn reads_pages_from_word() {
    html(
        r"<html xmlns:o='urn:schemas-microsoft-com:office:office'><head><style><!-- p.MsoNormal {margin:0} --></style></head>
        <body lang=EN-US><!--StartFragment--><p class=MsoTitle>Report<o:p></o:p></p><h2>Part one<o:p></o:p></h2>
        <p class=MsoNormal><b><span style='font-size:12.0pt;color:black'>Bold</span></b><span style='font-size:12.0pt'> and
        <i>italic</i> <span style='background:yellow;mso-highlight:yellow'>marked</span><o:p></o:p></span></p>
        <p class=MsoNormal><o:p>&nbsp;</o:p></p>
        <p class=MsoListParagraphCxSpFirst style='text-indent:-.25in;mso-list:l0 level1 lfo1'><![if !supportLists]><span
        style='font-family:Symbol;mso-list:Ignore'>·<span style='font:7.0pt'>&nbsp;&nbsp;&nbsp; </span></span><![endif]>First<o:p></o:p></p>
        <p class=MsoListParagraphCxSpMiddle style='mso-list:l0 level2 lfo1'><![if !supportLists]><span style='mso-list:Ignore'>o<span>&nbsp;
        </span></span><![endif]>Nested</p>
        <p class=MsoListParagraphCxSpLast style='mso-list:l0 level1 lfo1'><span style='mso-list:Ignore'>·<span>&nbsp;</span></span>Second</p>
        <p class=MsoNormal>Between</p>
        <p class=MsoListParagraph style='mso-list:l1 level1 lfo2'><span style='mso-list:Ignore'>3.<span>&nbsp;</span></span>Third</p>
        <p class=MsoListParagraph style='mso-list:l1 level1 lfo2'><span style='mso-list:Ignore'>4.<span>&nbsp;</span></span>Fourth</p>
        <p class=MsoNormal><img width=300 height=200 src='file:///C:/Users/me/image001.png'></p>
        <!--EndFragment--></body></html>",
        "
        # Report

        ## Part one

        **Bold** and *italic* <mark data-color=\"yellow\" style=\"background-color: yellow\">marked</mark>

        - First
          - Nested
        - Second

        Between

        3. Third
        4. Fourth",
    );
}

#[test]
fn reads_lists_from_word_on_the_web() {
    html(
        r#"<div class="ListContainerWrapper SCXW1"><ul class="BulletListStyle1"><li data-aria-posinset="1" data-aria-level="1"
        role="listitem"><p class="Paragraph"><span class="TextRun">One</span><span class="EOP">&nbsp;</span></p></li></ul></div>
        <div class="ListContainerWrapper SCXW1"><ul class="BulletListStyle2"><li data-aria-level="2"><p>Inner</p></li></ul></div>
        <div class="ListContainerWrapper SCXW1"><ul class="BulletListStyle1"><li data-aria-level="1"><p>Two</p></li></ul></div>"#,
        "
        - One&nbsp;
          - Inner
        - Two",
    );
}

#[test]
fn reads_pages_from_google_docs() {
    html(
        r#"<meta charset='utf-8'><b style="font-weight:normal;" id="docs-internal-guid-1"><h1 dir="ltr" style="line-height:1.38"><span
        style="font-size:20pt;color:#000000;font-weight:400;white-space:pre-wrap;">Title</span></h1><p dir="ltr"><span
        style="font-size:11pt;color:#000000;background-color:transparent;font-weight:400;font-style:normal;white-space:pre-wrap;">Plain and </span><span
        style="font-size:11pt;color:#000000;font-weight:700;white-space:pre-wrap;">bold</span><span
        style="font-size:11pt;color:#ff0000;font-weight:400;font-style:italic;white-space:pre-wrap;"> italic</span><span style="white-space:pre-wrap;"> </span><a
        href="https://a.b/" style="text-decoration:none;"><span style="color:#1155cc;font-weight:400;text-decoration:underline;white-space:pre-wrap;">link</span></a></p><br
        /><ul style="margin-top:0"><li dir="ltr" style="list-style-type:disc" aria-level="1"><p dir="ltr" role="presentation"><span
        style="white-space:pre-wrap;">One</span></p></li><ul><li dir="ltr" aria-level="2"><p dir="ltr"><span>Inner</span></p></li></ul><li
        dir="ltr" aria-level="1"><p dir="ltr"><span>Two</span></p></li></ul><ul><li role="checkbox" aria-checked="true"
        aria-level="1"><img src="data:image/png;base64,AAAA" width="18px" alt="checked" aria-roledescription="checked checkbox" /><p
        dir="ltr"><span>Done</span></p></li></ul></b><br class="Apple-interchange-newline">"#,
        "
        # Title

        Plain and **bold** *italic* [link](https://a.b/)

        - One
          - Inner
        - Two

        * [x] Done",
    );
}

#[test]
fn reads_pages_from_notion() {
    html(
        "<meta charset='utf-8'><!-- notionvc: 1234 --><h2>Plan</h2>\n<p>Some <strong>bold</strong> and <code>code</code></p>
        <ul>\n<li>[ ]  Open</li>\n<li>[x]  Done</li>\n</ul>\n<ul>\n<li>Item\n<ul>\n<li>Inner</li>\n</ul>\n</li>\n</ul>
        <pre><code class=\"language-jsx\">a();\n</code></pre>\n<aside>\n💡 Note\n</aside>",
        "
        ## Plan

        Some **bold** and `code`

        - [ ] Open
        - [x] Done

        * Item
          - Inner

        ```jsx
        a();
        ```

        💡 Note",
    );
    html(
        "<!-- notionvc: 1 --><ul><li>[ ]  <strong>Bold</strong> task</li><li>[x]  </li></ul>",
        "- [ ] **Bold** task\n- [x] &nbsp;",
    );
    // Elsewhere, brackets are just that.
    html("<ul><li>[ ] Open</li></ul>", "- \\[ \\] Open");
}

#[test]
fn reads_code_from_other_editors() {
    let expected = "```\nif (a) {\n\n  b();\n}\n```";
    html(
        "<div style=\"color: #d4d4d4;font-family: Menlo, Monaco, 'Courier New', monospace;white-space: pre;\"><div><span
        >if (a) {</span></div><br><div><span>  b();</span></div><div>}</div></div>",
        expected,
    );
    html(
        "<div class='highlight highlight-source-rust'><pre>fn a() {}</pre></div>",
        "```rust\nfn a() {}\n```",
    );
    html("<pre><code>a\n\n\n</code></pre>", "```\na\n\n\n```");
}

#[test]
fn reads_equations_and_players() {
    html(
        "<p>So <span class='katex'><span class='katex-mathml'><math><semantics><mrow>x2</mrow><annotation
        encoding='application/x-tex'>x^2</annotation></semantics></math></span><span class='katex-html'>x2</span></span>.</p>",
        "So $x^2$.",
    );
    html(
        "<iframe width='560' height='315' src='https://www.youtube.com/embed/dQw4w9WgXcQ?si=x&amp;start=30'></iframe>",
        "<div data-youtube-video=\"\" data-src=\"https://www.youtube.com/watch?v=dQw4w9WgXcQ\" data-start=\"30\" \
         data-width=\"560\" data-height=\"315\"><a href=\"https://www.youtube.com/watch?v=dQw4w9WgXcQ\">\
         https://www.youtube.com/watch?v=dQw4w9WgXcQ</a></div>",
    );
}

#[test]
fn rows_of_tables_become_lines() {
    html(
        "<table><tr><th>Name</th><th><b>Age</b></th></tr><tr><td><p>Ann</p></td><td>5</td></tr><tr><td></td><td></td></tr></table>",
        "Name | **Age**\n\nAnn | 5",
    );
    // A table that lays out a page.
    html(
        "<table><tr><td><h1>Menu</h1><ul><li>a</li></ul></td><td><p>Text</p></td></tr></table>",
        "# Menu\n\n- a\n\nText",
    );
    markdown("| a | b |\n|---|---|\n| 1 | 2 |", "a | b\n\n1 | 2");
}

#[test]
fn reads_markdown() {
    markdown(
        "Title\n=====\n\n* a\n* b\n\n  c\n\n7) seven\n\ntext\n\n    indented\n\n~~~js theme=dark showLineNumbers\nx\n~~~\n\nline  \nbreak\nsoft",
        "
        # Title

        - a

        - b

          c

        7. seven

        text

        ```
        indented
        ```

        ```js theme=dark showLineNumbers
        x
        ```

        line\\
        break soft",
    );
    markdown(
        "~~gone~~ <u>under</u> $a_b$ `a  b` &copy;",
        "~~gone~~ <u>under</u> $a_b$ `a  b` ©",
    );
    markdown(
        "[`code`](https://a.b \"The title\")",
        "[`code`](https://a.b \"The title\")",
    );
}

#[test]
fn turns_addresses_in_markdown_into_links() {
    let expected = "See <https://a.b/c_d_e?f=1&g=2>, or (<http://x.y/z_(w)>).";
    markdown("See https://a.b/c_d_e?f=1&g=2, or (http://x.y/z_(w)).", expected);
    markdown(expected, expected);
    markdown(
        "[here](<https://a.b/ c>) [b](a(1)b)",
        "[here](<https://a.b/ c>) [b](a(1)b)",
    );
    for text in ["`https://a.b`", "https\\://a.b", "xhttps://a.b", "https://"] {
        let doc = markdown_to_doc(text);
        assert!(!json(&doc).contains("link"), "{text}");
    }
}

#[test]
fn figures_are_images_with_a_caption() {
    html(
        "<figure><a href='/big'><picture><img src='a.png' alt='A'></picture></a>\
         <figcaption>The <b>big</b>\n one <i>(2024)</i></figcaption></figure><p>after</p>",
        r#"<figure><img src="a.png" alt="A"><figcaption>The big one (2024)</figcaption></figure>

after"#,
    );
    html(
        "<figure data-align='center'><img src='a.png'></figure><figure data-align='url(x)'><img src='b.png'></figure>",
        "<figure data-align=\"center\"><img src=\"a.png\"></figure>\n\n![](b.png)",
    );
    // What is not about a single image stays as it is.
    html(
        "<figure><pre>code</pre><figcaption>Listing 1</figcaption></figure>\
         <figure><img src='a.png'><img src='b.png'><figcaption>Both</figcaption></figure>",
        "```\ncode\n```\n\nListing 1\n\n![](a.png)\n\n![](b.png)\n\nBoth",
    );
}

#[test]
fn survives_absurd_nesting() {
    for text in [
        "<div>".repeat(3000) + "deep",
        "<b><i>".repeat(1000) + "deep",
        "<blockquote>".repeat(3000) + "deep",
        "<ul><li>".repeat(2000) + "deep",
        "<table><tr><td>".repeat(500) + "deep",
        "<pre><div>".repeat(1000) + "deep",
    ] {
        let doc = html_to_doc(&text);
        assert!(json(&doc).contains("deep"));
        doc_to_html(&json(&doc)).unwrap();
        doc_to_markdown(&json(&doc)).unwrap();
    }
    for text in [
        ">".repeat(3000) + " deep",
        "- ".repeat(3000) + "deep",
        "*a ".repeat(3000) + "deep",
        "[".repeat(3000) + "deep",
    ] {
        assert!(json(&markdown_to_doc(&text)).contains("deep"));
    }
}

#[test]
fn no_input_takes_forever() {
    let start = std::time::Instant::now();
    for part in [
        "<div>",
        "<ul><li>",
        "<pre>x",
        "<table><td>",
        "<div><table><td></div>",
        "<b>a<i>a</b>",
        "<a><p>",
    ] {
        html_to_doc(&part.repeat(150_000 / part.len()));
    }
    for part in [
        "*a ", "**a", "[", "![", "`a", "$a", "> ", "- a\n", "<b>", "<", "~~a", "https://",
    ] {
        let doc = markdown_to_doc(&part.repeat(50_000 / part.len()));
        doc_to_markdown(&serde_json::to_string(&doc).unwrap()).unwrap();
    }
    // Even without optimizations. Before there was a limit on nesting, this took minutes.
    assert!(start.elapsed().as_secs() < 40, "{:?}", start.elapsed());
}
