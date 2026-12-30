---
trigger: always_on
---

# YPmd_PC 프로젝트 개발 규칙

1. **아키텍처 및 통합 경계 유지**
   - 순수 Rust 코어(`ypmd_core`)는 Tauri·웹뷰에 의존하지 않도록 유지한다.
   - 추후 Phase 4(`YPmbok_PC` 통합)는 사용자의 명시적 승인 전까지 `YPmbok_PC` 저장소를 수정하지 않는다.

2. **포터블 저장소 원칙 (`%APPDATA%` / `%TEMP%` 사용 금지)**
   - 앱 설정(`config.json`), WebView2 프로필(`WEBVIEW2_USER_DATA_FOLDER`), PDF 내보내기 임시 HTML은 모두 `<exe_dir>\YPmd_Profile\` 아래에서만 생성·사용한다.
   - 임시 HTML/중간 산출물은 작업 종료 즉시 삭제한다.

3. **오프라인 우선 및 보안 기본값**
   - Mermaid 및 에디터 의존성은 모두 로컬 번들링하여 오프라인에서도 동일하게 동작해야 한다.
   - Mermaid `securityLevel: 'strict'`, Markdown HTML `ammonia` 화이트리스트 sanitize, 볼트 파일 접근 `Root::abs_checked` 경로 탈출 차단, 외부 링크 스킴 제한(`http://`, `https://`, `mailto:`)을 유지한다.

4. **다중 폴더 볼트 & 파일/폴더 이동**
   - 다중 열린 폴더(`roots: Vec<Root>`)와 폴더별 `VaultWatcher`, 루트별 자산 프로토콜(`ypmd-asset://localhost/r/<root_id>/<rel_path>`) 구조를 유지한다.
   - Windows 경로 비교 시 슬래시(`\`, `/`)·끝 슬래시·대소문자를 정규화(`sameFolderPath`)해 비교한다.
   - 사이드바 트리 내 드래그 앤 드롭은 Windows WebView2(`wry`) OLE 드롭 핸들러와 충돌하지 않도록 **포인터 기반 DnD**(`pointerdown` → 이동 임계값 → 플로팅 배지 → `elementFromPoint` → `pointerup`)를 유지한다. HTML5 `draggable` 방식으로 되돌리지 않는다.
   - 우클릭 `다른 폴더로 이동`은 단일 폴더 상대 경로 입력 대신 모든 열린 폴더와 하위 디렉터리를 선택할 수 있는 `MoveTargetModal`을 사용한다.
   - 동일 폴더 내 이동은 `planMove` → `RelinkConfirmModal`(링크 자동 수정)을 거치고, 타 폴더 간 이동은 `transferNode` 실행 후 열려 있는 탭 경로·미리보기·백링크를 함께 갱신한다.
   - OS 탐색기 → 창으로의 폴더/Markdown/이미지 드래그 앤 드롭(`WindowEvent::DragDrop` → `ypmd:drag-drop`) 동작을 깨뜨리지 않는다.

5. **다중 문서 탭 & 편집/미리보기/개요 동기화**
   - 탭 키는 `${folderPath}::${relPath}`로 구성해 서로 다른 폴더의 동명 문서가 충돌하지 않게 한다.
   - 보기 모드 3종(`편집만` | `미리보기만` | `나눠 보기`)과 독립적인 사이드바 `개요` 탭 구조를 유지한다.
   - 편집↔미리보기 양방향 텍스트 선택 강조(CSS Custom Highlight API + CodeMirror decoration)를 유지한다.
   - `개요`에서 절을 선택하면 황색 강조를 표시하고, 다른 사이드바 메뉴 이동 또는 편집기/미리보기에서 다른 절로 이동 시 고정 강조를 해제하며 현재 절을 추적한다.
   - 미리보기 스크롤 정렬은 `offsetTop` 대신 `getBoundingClientRect()` 기준 상대 좌표로 계산한다.

6. **Mermaid 라이트/다크 테마 격리 및 시인성 규칙**
   - 전역 `mermaid.initialize`는 **항상 기본 라이트 테마(`theme: 'default'`, `darkMode: false`)로 고정**한다. 다크 테마 `themeVariables`를 전역에 병합해 라이트 테마로 누수시키지 않는다.
   - 다크 테마 스타일은 `%%{init: ...}%%` + `html[data-theme="dark"] .ypmd-mermaid-wrap svg` CSS + `dark === true`일 때만 실행되는 `enhanceDarkMermaidSvg`로 완전 격리한다.
   - 모든 Mermaid 래퍼는 `data-mermaid-src` 및 `data-mermaid-theme`을 보관해 테마 전환 시 즉시 재렌더링한다.
   - HTML/PDF 내보내기 시 Mermaid SVG는 항상 라이트 테마 벡터로 생성한다.
   - 다이어그램별 다크 테마 주의사항:
     - `flowchart` / `stateDiagram` / `classDiagram` / `sequenceDiagram` / `gitGraph` / `journey`: 어두운 연결선·화살표 마커·노드/액터의 대비를 확보하고, 노란 `note` 카드 등 밝은 배경 위 텍스트는 어두운 색(`#1e293b`)을 유지한다.
     - `venn-beta`: Mermaid 13.0.0이 실제 출력하는 클래스(`.venn-area.venn-circle.venn-set-0` ~ `venn-set-7`)를 사용하고, 일반 `.node` 다크 채우기 규칙에서 `.venn-area`를 제외한다. `isInsideLightShape`는 `fill-opacity`/`opacity`를 반영하고 `.venn-area`를 건너뛰어 반투명 원 내부 글씨가 검정색으로 바뀌지 않도록 한다.
     - `treeView-beta`: `.treeView-node-line`은 밝은 인디고(`#818cf8`), `.treeView-node-dir` 및 아이콘은 `#93c5fd`, 파일 라벨은 `#f4f4f5`로 계층 구분을 유지한다.
     - `xychart-beta`: `.bar-plot-0` ~ `.bar-plot-4`는 어두운 채우기와 밝은 테두리를 사용하고, 막대 내부 수치 라벨은 `#f4f4f5` 볼드로 가독성을 확보한다.

7. **편집기·서식·스타일·단축키**
   - 한글 IME 조합 안전 UTF-16 델타 패치(`compositionstart`/`compositionend`)를 유지한다.
   - Tailwind v4 환경에서 다크 테마 전용 CSS는 `dark:` 유틸리티 대신 `html[data-theme="dark"]` 선택자를 사용한다.
   - 단축키 체계를 유지한다: `Ctrl+1~4`(제목 1~4), `Ctrl+5`(취소선), `Ctrl+B`(굵게), `Ctrl+I`(기울임), `Ctrl+K`(링크 넣기), `Ctrl+[`/`]`(내어/들여쓰기), `Ctrl+S`(저장), `Ctrl+O`(폴더 열기), `Ctrl+W`(탭 닫기), `Ctrl+Shift+F`(검색), `Ctrl+Shift+Y`(사이드바 토글).

8. **빌드·산출물·아이콘·UI 톤**
   - 최종 실행 파일 이름은 `target/release/ypmd.exe`(`src-tauri/Cargo.toml` `[[bin]] name = "ypmd"`, `tauri.conf.json` `mainBinaryName: "ypmd"`)를 유지한다.
   - 앱 아이콘은 초록(`#34D366`) `M↓` 배지를 유지해 `YPmbok_PC` 파란 아이콘과 구분한다.
   - 코드 변경 후 검증 순서: `npm run lint` → `npm run build` → `cargo test -p ypmd_core` → `cargo build --release --manifest-path src-tauri/Cargo.toml --features custom-protocol`.
   - 제목·버튼·알림에 AI 장식 이모지나 과장된 문구를 사용하지 않고, 간결하고 실무적인 데스크톱 앱 톤을 유지한다.
