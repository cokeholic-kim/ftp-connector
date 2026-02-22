# 프로젝트 개요

이 프로젝트는 브라우저에서 FTP 서버를 관리할 수 있는 간단한 웹 콘솔입니다.  
프론트엔드(Vite + React)와 백엔드(Node.js + Express)가 분리되어 있으며, 백엔드는 `basic-ftp`를 통해 FTP 서버와 통신합니다.

## 주요 기능
- FTP 연결 설정(호스트/포트/계정/TLS/경로)
- 디렉터리 목록 조회
- 폴더 생성, 파일/폴더 삭제, 이름 변경
- 파일 업로드/다운로드
- 텍스트 파일 편집 후 저장
- 최근 연결 정보 로컬 저장 및 퀵 버튼

## 구성
- 프론트엔드: `src/` (Vite + React)
- 백엔드: `server/index.js` (Express API)
- 정적 리소스: `public/`

## 주요 API
- `POST /api/list` 디렉터리 목록
- `POST /api/mkdir` 폴더 생성
- `POST /api/delete` 삭제
- `POST /api/rename` 이름 변경
- `POST /api/upload` 업로드
- `POST /api/download` 다운로드
- `POST /api/read` 텍스트 파일 읽기
- `POST /api/save` 텍스트 파일 저장

## 실행 스크립트
- `npm run dev` 프론트엔드 개발 서버
- `npm run server` 백엔드 API 서버
- `npm run dev:full` 프론트+백엔드 동시 실행
