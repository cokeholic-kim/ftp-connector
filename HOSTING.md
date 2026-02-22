# 서버 호스팅 가이드

이 프로젝트는 **프론트엔드 정적 파일**과 **백엔드 API 서버**를 함께 배포해야 합니다.  
개발용 Vite 서버 대신, 실제 서비스에서는 Vite 빌드 결과를 정적 호스팅하고 API 서버는 별도로 실행합니다.

## 1) 빌드 및 실행 기본 흐름
1. `npm install`
2. `npm run build` (프론트 빌드)
3. `npm run server` (백엔드 실행)

## 2) 백엔드 실행 환경
백엔드는 기본적으로 `8787` 포트를 사용합니다.  
포트를 바꾸려면 환경 변수 `FTP_UI_PORT`를 설정하세요.

예시:
```bash
FTP_UI_PORT=8080 node server/index.js
```

## 3) 프론트 정적 호스팅
`npm run build` 후 생성되는 `dist/` 폴더를 정적 호스팅에 배포합니다.

## 4) 프론트와 백엔드 연결
프론트는 `/api` 경로로 백엔드를 호출합니다.  
배포 환경에서는 다음 중 하나를 선택하세요.

1. **리버스 프록시 설정**
- Nginx/Apache에서 `/api` 요청을 백엔드로 프록시
- 나머지는 `dist/` 정적 파일 제공

2. **프론트 환경 변수로 API 주소 분리**
- Vite에서 `VITE_API_BASE` 같은 값을 사용하도록 수정
- 빌드시 API 주소를 고정하거나 런타임 설정 파일을 사용

## 5) Nginx 예시 (권장)
```nginx
server {
  listen 80;
  server_name example.com;

  root /var/www/ftp-ui/dist;
  index index.html;

  location / {
    try_files $uri /index.html;
  }

  location /api/ {
    proxy_pass http://127.0.0.1:8787/;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  }
}
```

## 6) 프로세스 관리
운영 환경에서는 `pm2`나 `systemd`로 백엔드 프로세스를 관리하는 것을 권장합니다.

## 7) 보안 주의사항
- FTP 계정 정보는 클라이언트에서 입력되며 서버로 전달됩니다.
- HTTPS(SSL)로 서비스하여 자격증명 노출을 방지하세요.
- 공용 PC에서는 “퀵 연결” 저장을 지우는 것을 권장합니다.
