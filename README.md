# YPmd_PC

`ezmdnote.exe`(Go + Wails v3 + `goldmark`)를 **Rust(`ypmd_core`) + Tauri v2 + React 19 + CodeMirror 6 + `comrak`**으로 리팩토링한 독립 실행형 개인 마크다운 노트 에디터입니다. 추후 `YPmbok_PC`에 통합하기 쉽도록 동일 기술 스택 및 모듈 경계로 설계되었습니다.

## 디렉터리 구조

```text
YPmd_PC/
├── Cargo.toml                  # Cargo 워크스페이스 루트 (ypmd_core + src-tauri)
├── package.json                # React 19, Vite 8, Tailwind CSS v4, CodeMirror 6
├── ypmd.html                   # 프론트엔드 엔트리 (YPmbok_PC의 ypmind.html과 동일 패턴)
├── ypmd_core/                  # 순수 Rust 코어 라이브러리 (Tauri 비의존 — Phase 4 통합용)
│   └── src/
│       ├── types.rs            # 공통 DTO (TreeNode, DocInfo, Plan, Search, Table, PdfOptions)
│       ├── textdelta.rs        # UTF-16 ↔ UTF-8 오프셋 변환 및 델타 패치
│       ├── assets.rs           # 이미지 매직 바이트 검증, 번호 부여, 경로 해석
│       ├── mdtable.rs          # GFM 표 파싱/삽입/치환 및 CJK 유니코드 폭 정렬
│       ├── render.rs           # comrak 기반 Markdown→HTML, frontmatter, #태그, 쪽 나눔, ammonia sanitize
│       ├── search.rs           # rayon 병렬 검색, 정규식/제목 전용/태그 필터, 태그 집계
│       ├── export.rs           # 단독 HTML 내보내기 (이미지 Base64 임베딩, @page 마진 CSS)
│       └── notefs/             # 볼트 루트, 원자적 저장, 충돌 감지, relink 계획/롤백, 휴지통, notify 워처
├── src-tauri/                  # Tauri v2 Windows 데스크톱 셸
│   └── src/
│       ├── config.rs           # <exe_dir>/YPmd_Profile/config.json 영속화 (포터블)
│       ├── dialogs.rs          # Win32 네이티브 폴더/열기/저장 대화상자 및 탐색기 연동
│       ├── pdf_print.rs        # 숨김 WebView2 창 기반 ICoreWebView2_7::PrintToPdf 직접 호출
│       └── lib.rs              # ypmd-asset:// 커스텀 프로토콜, IPC 커맨드, 단일 인스턴스
└── src/
    ├── desktopBridge.ts        # Tauri IPC 브리지 (`ypmdApi`)
    ├── editor/CodeMirrorEditor.tsx
    └── components/             # Sidebar, OutlineBacklinks, PreviewPane, Modals
```

## 주요 단축키

- `Ctrl+O`: 노트 폴더 열기
- `Ctrl+S`: 현재 문서 저장
- `Ctrl+5`: 취소선 (`~~텍스트~~`)
- `Ctrl+Shift+F`: 노트 검색 탭 열기
- `Ctrl+Shift+Y`: 사이드바 토글

## 개발 및 검증 명령

```powershell
# TypeScript 타입 체크
npm run lint

# 프론트엔드 프로덕션 빌드 (dist/ypmd.html)
npm run build

# 순수 Rust 코어 단위/통합 테스트
cargo test -p ypmd_core

# 전체 워크스페이스 테스트
npm run test:all

# 단일 실행 파일 릴리스 빌드 (target/release/ypmd.exe)
npm run build:exe
```

## 보안 원칙

- 모든 볼트 문서/이미지 경로는 `Root::abs_checked`로 정규화 및 루트 경계 검증(`Path Traversal` 차단)을 거칩니다.
- Markdown 렌더링 출력은 `ammonia` 화이트리스트 sanitize를 기본 적용합니다(`<script>`, `onerror` 등 차단).
- 외부 링크는 시스템 브라우저로만 열며 `http://`, `https://`, `mailto:` 스킴만 허용합니다.
