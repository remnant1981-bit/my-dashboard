# SMG 홈페이지 전수 점검 (2026-12-06) — 개선 방향 메모 (미반영)

## 수정 필요
- A1 업력 표기 혼재: 히어로 통계 "35년+"(data/site-data.js stats), 히어로 부제 "35년 제조 기술력"(hero.subtitle), About 배지 "36+"(js/app.js:260 자동 계산), 연혁 제목 "35년의 기술 축적"(about.html:34, en/about.html:36), 본문 "30여 년 이상"(site-data.js about.body), 영문 "35 years"/"more than 30 years"(site-data-en.js 46·82)
  → 권장: "1990년 설립 · 36년" 연도 자동 계산으로 통일 (결정 대기)
- A2 온도 스펙트럼 17/19종: STW 써모웰·SPT 압력 트랜스미터 tmin/tmax 없음 → 카탈로그 값 추가 (값 확인 필요)

## 개선 권장
- B1 하드코딩 → 데이터: js/app.js:371 기업정보 표(주요제품·인증), js/app.js:156 푸터 소개 문구, about.html 연혁 제목, js/app.js:260 배지 영문 라벨
- B2 툴팁: KO/EN 버튼 title "English"만 → "English / 한국어로 보기", 채팅 버튼(js/chat.js:41) title·운영시간 표시
- B3 SEO: 짧은 description(privacy 14자, cases 21자, product.html 31자, notice 40자) 보강, STR·STC "방폭 RTD/열전대", GB·MB "액체수소(LH₂) 피드스루" 키워드
- C1 사명: 헤더 서브 "SUNGSIL MFG"(site-data.js brandSub) vs 정식 "SMG Co., Ltd." → 유지 권장 (결정 대기)

## 정상 확인
- ShieldLoc 24곳 정확, 더미 문구·깨진 경로 0, 공지 4건 실제 내용, 제품 19종 사양 완비
- 견적 담기 → 헤더 카운트 증가 → 문의 폼 품목 자동 바인딩(hidden items) 정상, 제출 경로(Web3Forms→Formspree→메일앱 + 시트) 정상
- 카탈로그 PDF 3곳 동일 파일 연결, 온도 스펙트럼 PC 호버·모바일 터치 정상
- 모바일 360/390/430px 주요 12페이지 가로 넘침 없음, 메인 카피 2줄 정상
- http→https, sungsil.com→www 301 정상. HSTS 등 헤더는 GitHub Pages 구조상 불가
- 데이터 분리(site-data.js·admin.html) 이미 갖춰짐
