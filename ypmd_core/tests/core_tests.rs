use std::fs;
use tempfile::TempDir;
use ypmd_core::export;
use ypmd_core::mdtable;
use ypmd_core::notefs::{relink, trash, Root, Session};
use ypmd_core::search;
use ypmd_core::{PdfOptions, SearchQuery, TableAlign, TableData};

fn minimal_png() -> Vec<u8> {
    vec![
        0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48,
        0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00,
        0x00, 0x90, 0x77, 0x53, 0xDE,
    ]
}

#[test]
fn vault_crud_conflict_and_traversal_guard() {
    let tmp = TempDir::new().unwrap();
    let mut sess = Session::new();
    let root = sess.open_root(tmp.path()).unwrap().clone();

    // Path traversal blocked
    assert!(root.abs_checked("../escape.md").is_err());

    let doc = root
        .create_doc("notes", "시작하기", "# 시작하기\n\n내용입니다 #설계\n")
        .unwrap();
    assert_eq!(doc.path, "notes/시작하기.md");

    let opened = sess.open_doc(&doc.path).unwrap();
    assert_eq!(opened.text, "# 시작하기\n\n내용입니다 #설계\n");

    // Simulate external modification
    let abs = root.abs_checked(&doc.path).unwrap();
    fs::write(&abs, "# 외부 수정됨\n").unwrap();
    let st = sess.check_external_change();
    assert_eq!(st.status, "modified");

    // Non-forced save returns Conflict
    let err = sess.save_current("# 내 편집\n", false).unwrap_err();
    assert!(matches!(err, ypmd_core::CoreError::Conflict { .. }));

    // Keep mine allows saving over external edit
    sess.keep_mine().unwrap();
    sess.save_current("# 내 편집\n", false).unwrap();
    assert_eq!(root.read_doc_raw(&doc.path).unwrap(), "# 내 편집\n");
}

#[test]
fn relink_on_move_and_rename_updates_all_backlinks() {
    let tmp = TempDir::new().unwrap();
    let root = Root::open(tmp.path()).unwrap();

    let png_link = root
        .save_image("guides/alpha.md", &minimal_png(), Some("diagram.png"))
        .unwrap();
    assert_eq!(png_link, "assets/diagram.png");

    root.create_doc(
        "guides",
        "alpha",
        "# Alpha\n\n![다이어그램](assets/diagram.png)\n\n참고: [Beta](../ref/beta.md)\n",
    )
    .unwrap();
    root.create_doc(
        "ref",
        "beta",
        "# Beta\n\n돌아가기: [Alpha](../guides/alpha.md#section)\n",
    )
    .unwrap();

    // Check backlinks before move
    let bl = relink::backlinks(&root, "guides/alpha.md");
    assert_eq!(bl.len(), 1);
    assert_eq!(bl[0].path, "ref/beta.md");

    // Plan and execute move of `guides/alpha.md` into `archive/`
    root.create_folder("", "archive").unwrap();
    let plan = relink::plan_move(&root, "guides/alpha.md", "archive").unwrap();
    assert_eq!(plan.new_path, "archive/alpha.md");
    assert!(plan.total_links >= 2);

    // Mismatched digest must be rejected
    let bad = relink::execute_move_or_rename(&root, "guides/alpha.md", "archive/alpha.md", Some("wrong"));
    assert!(matches!(bad, Err(ypmd_core::CoreError::PlanMismatch)));

    let res = relink::execute_move_or_rename(
        &root,
        "guides/alpha.md",
        &plan.new_path,
        Some(&plan.digest),
    )
    .unwrap();
    assert!(res.relinked_docs >= 2);

    let beta = root.read_doc_raw("ref/beta.md").unwrap();
    assert!(beta.contains("../archive/alpha.md#section"), "beta was: {beta}");

    let alpha = root.read_doc_raw("archive/alpha.md").unwrap();
    assert!(alpha.contains("../guides/assets/diagram.png"), "alpha was: {alpha}");

    // Trash info reports remaining backlinks & unused images
    let tinfo = trash::trash_info(&root, "archive/alpha.md").unwrap();
    assert_eq!(tinfo.backlinks.len(), 1);
    assert_eq!(tinfo.unused_images, vec!["guides/assets/diagram.png"]);
}

#[test]
fn search_tags_tables_and_html_export() {
    let tmp = TempDir::new().unwrap();
    let root = Root::open(tmp.path()).unwrap();
    root.save_image("a.md", &minimal_png(), Some("ok.png")).unwrap();
    root.create_doc(
        "",
        "a",
        "---\ntags: [rust, 설계]\n---\n\n# Rust 노트\n\n![ok](assets/ok.png)\n![miss](assets/missing.png)\n\n본문 키워드 검색테스트 #백엔드\n",
    )
    .unwrap();
    root.create_doc("", "b", "# 기타\n\n다른 문서 #백엔드\n").unwrap();

    // Tag aggregation
    let tag_list = search::tags(&root);
    assert!(tag_list.iter().any(|t| t.name == "백엔드" && t.count == 2));

    // Keyword + tag search
    let sr = search::search(
        &root,
        &SearchQuery {
            text: "키워드".to_string(),
            regex: false,
            title_only: false,
            tag: Some("백엔드".to_string()),
            case_sensitive: false,
            max_results: None,
        },
    )
    .unwrap();
    assert_eq!(sr.hits.len(), 1);
    assert_eq!(sr.hits[0].path, "a.md");

    // Regex search
    let rr = search::search(
        &root,
        &SearchQuery {
            text: "검색.*트".to_string(),
            regex: true,
            title_only: false,
            tag: None,
            case_sensitive: false,
            max_results: None,
        },
    )
    .unwrap();
    assert_eq!(rr.hits.len(), 1);

    // HTML export embeds existing image & reports missing image
    let raw = root.read_doc_raw("a.md").unwrap();
    let (html, missing) = export::build_page(&raw, "a.md", "Rust 노트", Some(&root), &PdfOptions::default());
    assert!(html.contains("data:image/png;base64,"));
    assert_eq!(missing, vec!["assets/missing.png"]);

    // Table insert & format
    let tbl = TableData {
        headers: vec!["항목".into(), "값".into()],
        aligns: vec![TableAlign::Left, TableAlign::Right],
        rows: vec![vec!["속도".into(), "100".into()]],
    };
    let inserted = mdtable::insert("# 제목\n본문", 1, &tbl);
    assert!(mdtable::find_at(&inserted, 2).is_some());
}
