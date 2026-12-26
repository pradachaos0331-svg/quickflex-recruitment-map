import os, re, json, time, sys, urllib.parse, unicodedata
from difflib import SequenceMatcher
from pathlib import Path
from selenium import webdriver
from selenium.webdriver.common.by import By

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
DATA.mkdir(exist_ok=True)
DB = DATA / "jobs.json"
INDEX = ROOT / "index.html"

DEFAULT_BOARD = "https://cafe.naver.com/f-e/cafes/31353120/menus/11?viewType=L"

def get_inputs():
    pages = int(os.getenv("PAGES_TO_SCRAPE", "10"))
    board = os.getenv("BOARD_URL", "").strip()
    event_path = os.getenv("GITHUB_EVENT_PATH")
    if event_path and Path(event_path).exists():
        try:
            event = json.loads(Path(event_path).read_text(encoding="utf-8"))
            inputs = event.get("inputs", {})
            board = board or inputs.get("board_url", "").strip()
            pages = int(inputs.get("pages", pages))
        except Exception:
            pass
    return board or DEFAULT_BOARD, max(1, min(pages, 30))

def canon(url):
    url = urllib.parse.urljoin("https://cafe.naver.com", url)
    m = re.search(r"/f-e/cafes/(\d+)/articles/(\d+)", url)
    if m:
        return f"https://cafe.naver.com/f-e/cafes/{m.group(1)}/articles/{m.group(2)}"
    m = re.search(r"articleid=(\d+)", url)
    if m:
        return f"https://cafe.naver.com/ca-fe/cafes/31353120/articles/{m.group(1)}"
    return url.split("#")[0]

def old_jobs():
    if DB.exists():
        try:
            raw = json.loads(DB.read_text(encoding="utf-8"))
            if isinstance(raw, list):
                return raw
        except Exception:
            pass
    # 최초 실행 시 기존 사이트에 내장된 구인정보를 보존
    if INDEX.exists():
        html = INDEX.read_text(encoding="utf-8")
        m = re.search(r"const\s+jobs\s*=\s*(\[.*?\]);", html, re.S)
        if m:
            try:
                data = json.loads(m.group(1))
                return data if isinstance(data, list) else []
            except Exception:
                pass
    return []

def classify(title, body):
    text = f"{title} {body}"
    groups = {
      "서울":"강남 강동 강북 강서 관악 광진 구로 금천 노원 도봉 동대문 동작 마포 서대문 서초 성동 성북 송파 양천 영등포 용산 은평 종로 중구 중랑",
      "경기":"수원 성남 분당 판교 의정부 안양 부천 광명 평택 동두천 안산 고양 일산 과천 구리 남양주 오산 시흥 군포 의왕 하남 용인 수지 기흥 처인 파주 이천 안성 김포 화성 동탄 광주 곤지암 양주 포천 여주 연천 가평 양평",
      "인천":"계양 미추홀 남동 부평 서구 연수 송도 청라 검단 영종 강화 옹진",
      "부산":"해운대 사하 부산진 동래 북구 사상 금정 연제 수영 기장 동구 중구 영도 서구",
      "대구":"달서 수성 달성 북구 동구 서구 남구 중구",
      "광주":"광산 북구 서구 남구 동구",
      "대전":"유성 서구 대덕 중구 동구",
      "울산":"울주 남구 북구 동구 중구",
      "강원":"춘천 원주 강릉 동해 태백 속초 삼척 홍천 횡성 영월 평창 정선 철원 화천 양구 인제 고성 양양",
      "충북":"청주 충주 제천 보은 옥천 영동 증평 진천 괴산 음성 단양",
      "충남":"천안 공주 보령 아산 서산 논산 계룡 당진 금산 부여 서천 청양 홍성 예산 태안",
      "전북":"전주 군산 익산 정읍 남원 김제 완주 진안 무주 장수 임실 순창 고창 부안",
      "전남":"목포 여수 순천 나주 광양 담양 곡성 구례 고흥 보성 화순 장흥 강진 해남 영암 무안 함평 영광 장성 완도 진도 신안",
      "경북":"포항 경주 김천 안동 구미 영주 영천 상주 문경 경산 군위 의성 청송 영양 영덕 청도 고령 성주 칠곡 예천 봉화 울진 울릉",
      "경남":"창원 마산 진해 진주 통영 사천 김해 밀양 거제 양산 의령 함안 창녕 고성 남해 하동 산청 함양 거창 합천",
      "제주":"제주 서귀포"
    }
    explicit = ["서울","경기","인천","부산","대구","광주","대전","울산","세종","강원","충북","충남","전북","전남","경북","경남","제주"]
    for sido in explicit:
        if sido in text:
            for district in groups.get(sido, "").split():
                if district in text:
                    return sido, district
            return sido, "세부지역 미상"
    for sido, districts in groups.items():
        for district in districts.split():
            if district in text:
                return sido, district
    return "기타/전국", "세부지역 미상"

def shift(title, body):
    t = title + " " + body
    day = "주간" in t
    night = any(k in t for k in ("야간","새벽","심야"))
    if day and night: return "주/야간"
    if day: return "주간"
    if night: return "야간"
    return "근무시간 미상"


def normalize_text(value):
    value = unicodedata.normalize("NFKC", value or "").lower()
    value = re.sub(r"[^0-9a-z가-힣]", "", value)
    return value

def extract_company(title, body):
    text = f"{title}\\n{body}"
    patterns = [
        r"(?:회사명|업체명|상호명|상호|업체)\\s*[:：：]\\s*([^\\n|,]{2,35})",
        r"(?:회사|업체)\\s*[:：]\\s*([^\\n|,]{2,35})"
    ]
    for pattern in patterns:
        m = re.search(pattern, text, re.I)
        if m:
            value = re.sub(r"\\s+", " ", m.group(1)).strip(" .·-")
            if value and value not in ("미정", "협의", "문의"):
                return value
    # 회사/대리점명이 제목 앞부분에 명시된 경우만 보수적으로 추출
    m = re.match(r"\\s*\\[([^\\]]{2,25}(?:로지스|물류|택배|대리점|㈜|주식회사)[^\\]]*)\\]", title)
    return m.group(1).strip() if m else ""

def same_recruitment(a, b):
    ta, tb = normalize_text(a.get("제목", "")), normalize_text(b.get("제목", ""))
    if not ta or not tb:
        return False
    # 제목이 사실상 동일해야 하며, 회사명 또는 작성자까지 일치해야 중복으로 확정
    title_match = ta == tb or SequenceMatcher(None, ta, tb).ratio() >= 0.94
    if not title_match:
        return False
    author_a = normalize_text(a.get("작성자", ""))
    author_b = normalize_text(b.get("작성자", ""))
    company_a = normalize_text(a.get("회사명", ""))
    company_b = normalize_text(b.get("회사명", ""))
    same_author = bool(author_a and author_b and author_a == author_b and author_a != normalize_text("작성자 미상"))
    same_company = bool(company_a and company_b and company_a == company_b)
    if not (same_author or same_company):
        return False
    # 지역 또는 주야간 조건이 명백히 다르면 별도 공고로 보존
    for key in ("시_도", "시_군_구", "주야간"):
        va, vb = normalize_text(a.get(key, "")), normalize_text(b.get(key, ""))
        if va and vb and va != vb and va not in ("세부지역미상", "근무시간미상") and vb not in ("세부지역미상", "근무시간미상"):
            return False
    return True

def main():
    board_url, pages = get_inputs()
    jobs = old_jobs()
    by_link = {canon(x.get("링크","")): i for i, x in enumerate(jobs) if x.get("링크")}
    print(f"기존 공개 데이터 {len(jobs)}건 / 수집 페이지 {pages} / 로그인 없이 공개글만 수집")
    opts = webdriver.ChromeOptions()
    opts.add_argument("--headless=new")
    opts.add_argument("--no-sandbox")
    opts.add_argument("--disable-dev-shm-usage")
    opts.add_argument("--disable-gpu")
    opts.add_argument("--window-size=1440,1200")
    opts.add_argument("--lang=ko-KR")
    opts.add_argument("--disable-blink-features=AutomationControlled")
    driver = webdriver.Chrome(options=opts)
    found = 0
    try:
        for page in range(1, pages + 1):
            parts = urllib.parse.urlsplit(board_url)
            q = urllib.parse.parse_qs(parts.query)
            q["viewType"] = ["L"]; q["page"] = [str(page)]
            page_url = urllib.parse.urlunsplit((parts.scheme, parts.netloc, parts.path, urllib.parse.urlencode(q, doseq=True), parts.fragment))
            print(f"[{page}/{pages}] 목록 접속: {page_url}")
            driver.get(page_url); time.sleep(2.5)
            if "nid.naver.com" in driver.current_url:
                print("로그인 화면으로 이동했습니다. 공개 접근이 제한된 게시판일 수 있어 수집을 중단합니다.")
                break
            try: driver.switch_to.frame("cafe_main")
            except Exception: pass
            links = []
            for a in driver.find_elements(By.CSS_SELECTOR, "a.article, a[href*='/articles/'], a[href*='articleid=']"):
                href = a.get_attribute("href")
                if href:
                    u = canon(href)
                    if u not in links: links.append(u)
            print(f"  게시글 링크 {len(links)}개")
            for link in links:
                try:
                    driver.switch_to.default_content()
                    driver.get(link); time.sleep(1.4)
                    try: driver.switch_to.frame("cafe_main")
                    except Exception: pass
                    def first_text(selectors):
                        for selector in selectors:
                            els = driver.find_elements(By.CSS_SELECTOR, selector)
                            if els and els[0].text.strip(): return els[0].text.strip()
                        return ""
                    title = first_text(["h3.title_text",".ArticleTitle .title_text","h2.title","h1"])
                    body = first_text(["div.se-main-container","div.ContentRenderer","div.article_viewer","div#postViewArea"])
                    date = first_text(["span.date",".article_info .date",".ArticleDate"])
                    writer = first_text(["button.nickname",".profile_info .nick"])
                    if not title: continue
                    sido, district = classify(title, body)
                    item = {"작성일":date,"작성자":writer or "작성자 미상","제목":re.sub(r"\s+"," ",title).strip(),"본문":body,"링크":link,"시_도":sido,"시_군_구":district,"주야간":shift(title,body)}
                    jobs.append(item); known.add(link); found += 1
                    print("  신규:", title[:60])
                except Exception as e:
                    print("  게시글 오류:", str(e)[:180])
    finally:
        driver.quit()
    if not jobs:
        raise RuntimeError("수집 결과가 0건이고 기존 데이터도 없어 사이트 데이터를 변경하지 않았습니다.")
    # URL 중복을 먼저 제거하고, 회사명/작성자와 제목이 함께 일치하는 동일 구인만 통합
    url_dedup = {}
    for item in jobs:
        link = canon(item.get("링크",""))
        if link:
            item["링크"] = link
            url_dedup[link] = item
    unique_jobs = []
    duplicate_count = 0
    for item in url_dedup.values():
        match_index = next((i for i, kept in enumerate(unique_jobs) if same_recruitment(kept, item)), None)
        if match_index is None:
            unique_jobs.append(item)
            continue
        duplicate_count += 1
        kept = unique_jobs[match_index]
        # 같은 구인글이면 최신 수집 항목을 우선하고, 원문 링크 하나만 유지
        if item.get("작성일") and (not kept.get("작성일") or item.get("작성일") > kept.get("작성일")):
            unique_jobs[match_index] = item
    jobs = unique_jobs
    # 지도에는 중복 판정에 필요한 회사명/작성자와 표시 필드를 함께 보관
    public_fields = ["시_도", "시_군_구", "주야간", "제목", "링크", "작성자", "회사명"]
    jobs = [{key: item.get(key, "") for key in public_fields} for item in jobs]
    DB.write_text(json.dumps(jobs, ensure_ascii=False, indent=2), encoding="utf-8")
    html = INDEX.read_text(encoding="utf-8")
    payload = json.dumps(jobs, ensure_ascii=False).replace("</", "<\\/")
    html, n = re.subn(r"const\s+jobs\s*=\s*\[.*?\];", "const jobs = " + payload + ";", html, count=1, flags=re.S)
    if n != 1:
        raise RuntimeError("index.html의 기존 jobs 데이터 위치를 찾지 못했습니다. 안전을 위해 페이지를 덮어쓰지 않았습니다.")
    INDEX.write_text(html, encoding="utf-8")
    print(f"완료: 신규 {found}건 / 중복 제거 {duplicate_count}건 / 최종 {len(jobs)}건")
if __name__ == "__main__":
    main()
