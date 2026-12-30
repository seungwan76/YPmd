# Git Skills Guide (YPmd_PC)

이 문서는 `YPmd_PC`의 `.agents/skills/` 아래 Git 스킬(7종)의 **사용법과 프로젝트 기준 변수**를 정리한 안내서입니다.

## 1. 전체 스킬 요약

| 스킬 | 경로 | 성격 | 핵심 용도 |
| --- | --- | --- | --- |
| `git-status` | `.agents/skills/git-status/SKILL.md` | 읽기 전용 | 저장소·브랜치·upstream·원격 브랜치·보안/대용량 점검 |
| `git-pull` | `.agents/skills/git-pull/SKILL.md` | 로컬 갱신 | 현재 브랜치 기준 `--ff-only` pull |
| `git-push` | `.agents/skills/git-push/SKILL.md` | 로컬+원격 변경 | 변경 점검 후 스테이징·커밋·현재 브랜치 push |
| `git-branch-sync` | `.agents/skills/git-branch-sync/SKILL.md` | 다중 원격 변경 | 특정 커밋 또는 `.agents/` 공통 파일을 여러 브랜치에 반영 |
| `git-merge` | `.agents/skills/git-merge/SKILL.md` | 병합/승격 | `feature/* → develop → main` 병합(테스트·충돌 방지 포함) |
| `git-undo` | `.agents/skills/git-undo/SKILL.md` | 복구 | 언스테이징, 파일 복원, 미푸시 커밋 취소(`--soft`), 푸시된 커밋 `revert` |
| `git-branch` | `.agents/skills/git-branch/SKILL.md` | 브랜치 관리 | 브랜치 목록 조회·생성·전환·정리 |

## 2. 프로젝트 변수

| 항목 | `YPmd_PC` 값 |
| --- | --- |
| 원격 저장소 | `https://github.com/seungwan76/YPmd.git` |
| Git author | `Seungwan Ryu <seungwan76@gmail.com>` |
| 제외 패턴 | `.env`, `.env.local`, `YPmd_Profile/`, `node_modules/`, `dist/`, `src-tauri/target/`, `src-tauri/gen/`, `target/` (**`target/release/ypmd.exe`는 추적 허용**), `*.log`, credentials/keys |
| 사전 검증 명령 | `npm run lint && npm run build && cargo test -p ypmd_core` |
| 핵심 소스 경로 | `src/`, `src-tauri/`, `ypmd_core/` |
| 릴리즈 재빌드 명령 | `cargo build --release --manifest-path src-tauri/Cargo.toml --features custom-protocol` (`target/release/ypmd.exe`) |

## 3. 자주 쓰는 워크플로우

1. **작업 시작**: `git-status` → `git-pull`
2. **일반 기능 작업 마무리**: `git-status` → `git-push`
3. **스킬/규칙/문서 공통 수정 전파**: `git-push` → `git-branch-sync`
4. **브랜치 병합/승격**: `git-status` → `git-merge` (`feature/* → develop → main`)
5. **실수 복구**: `git-status` → `git-undo`
