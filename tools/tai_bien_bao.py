#!/usr/bin/env python3
"""Tải toàn bộ biển báo giao thông Việt Nam dạng SVG trên Wikimedia Commons,
kèm mô tả tiếng Việt / tiếng Anh, xuất JSON + CSV và đóng gói thành một tệp ZIP.
"""

import csv
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from html import unescape

API = "https://commons.wikimedia.org/w/api.php"
ROOT_CATEGORY = "Category:SVG road signs in Vietnam"
MAX_DEPTH = 4
BATCH = 40

REQUEST_DELAY = 0.6
PASSES = 5

OUT_DIR = "out"
SVG_DIR = os.path.join(OUT_DIR, "svg")
ZIP_PATH = os.path.join(OUT_DIR, "bien-bao-giao-thong-viet-nam.zip")
JSON_PATH = os.path.join(OUT_DIR, "bien-bao-giao-thong-viet-nam.json")
CSV_PATH = os.path.join(OUT_DIR, "bien-bao-giao-thong-viet-nam.csv")
TXT_PATH = os.path.join(OUT_DIR, "lien-ket-svg-viet-nam.txt")
README_PATH = os.path.join(OUT_DIR, "README.txt")
ZIP_PREFIX = "bien-bao-giao-thong-viet-nam"

USER_AGENT = (
    "BienBaoGTVT/1.0 (Wikimedia Commons Vietnamese road sign archiver; "
    "https://github.com/ThanhTaxiXanh/BienBaoGTVT)"
)

GROUP_RULES = (
    (("prohibitory",), "Biển báo cấm"),
    (("warning",), "Biển báo nguy hiểm và cảnh báo"),
    (("mandatory",), "Biển hiệu lệnh"),
    (("priority",), "Biển báo ưu tiên"),
    (("additional",), "Biển phụ"),
    (("special regulation", "regulatory"), "Biển quy định"),
    (("indication", "information"), "Biển chỉ dẫn"),
)

PREFIX_RULES = (
    ("IE", "Biển chỉ dẫn"),
    ("DP", "Biển phụ"),
    ("RE", "Biển quy định"),
    ("SG", "Biển chỉ dẫn"),
    ("SH", "Biển chỉ dẫn"),
    ("P", "Biển báo cấm"),
    ("W", "Biển báo nguy hiểm và cảnh báo"),
    ("R", "Biển hiệu lệnh"),
    ("I", "Biển chỉ dẫn"),
    ("S", "Biển phụ"),
)


def log(message):
    print(message, flush=True)


def api(params, attempts=5):
    payload = dict(params)
    payload["format"] = "json"
    payload["formatversion"] = "2"
    body = urllib.parse.urlencode(payload).encode("utf-8")

    last_error = None
    for attempt in range(attempts):
        request = urllib.request.Request(
            API,
            data=body,
            headers={
                "User-Agent": USER_AGENT,
                "Content-Type": "application/x-www-form-urlencoded",
            },
        )
        try:
            with urllib.request.urlopen(request, timeout=90) as response:
                data = json.loads(response.read().decode("utf-8"))
            if "error" in data:
                raise RuntimeError(data["error"].get("info", "Commons API error"))
            return data
        except Exception as exc:  # noqa: BLE001
            last_error = exc
            log("API lỗi (lần %d): %s" % (attempt + 1, exc))
            time.sleep(2 * (attempt + 1))

    raise RuntimeError("Không gọi được Commons API: %s" % last_error)


def collect_titles():
    seen = set()
    titles = []
    queue = [(ROOT_CATEGORY, 0)]

    while queue:
        category, depth = queue.pop(0)
        cont = None

        while True:
            params = {
                "action": "query",
                "list": "categorymembers",
                "cmtitle": category,
                "cmlimit": "500",
                "cmtype": "file|subcat",
            }
            if cont:
                params["cmcontinue"] = cont

            data = api(params)
            for member in data.get("query", {}).get("categorymembers", []):
                if member["ns"] == 6:
                    if member["title"] not in seen:
                        seen.add(member["title"])
                        titles.append(member["title"])
                elif (
                    member["ns"] == 14
                    and depth < MAX_DEPTH
                    and re.search(r"vietnam|việt nam", member["title"], re.IGNORECASE)
                ):
                    queue.append((member["title"], depth + 1))

            cont = data.get("continue", {}).get("cmcontinue")
            if not cont:
                break
            time.sleep(0.1)

        log("Đã tìm thấy %d tệp…" % len(titles))

    return sorted(titles)


def fetch_metadata(titles):
    pages = {}

    for start in range(0, len(titles), BATCH):
        chunk = titles[start:start + BATCH]
        data = api(
            {
                "action": "query",
                "prop": "imageinfo|categories",
                "titles": "|".join(chunk),
                "iiprop": "url|size|extmetadata",
                "cllimit": "500",
            }
        )
        for page in data.get("query", {}).get("pages", []):
            if page.get("missing"):
                continue
            pages[page["title"]] = page

        log("Đã lấy mô tả %d/%d…" % (min(start + BATCH, len(titles)), len(titles)))
        time.sleep(0.15)

    return pages


def strip_html(value):
    if not value:
        return ""
    text = re.sub(r"<[^>]*>", " ", str(value))
    text = unescape(text)
    return re.sub(r"\s+", " ", text).strip()


VIETNAMESE_HINT = re.compile(
    r"[ăâđêôơưạảãáàằẳẵắầẩẫấậệẻẽếềểễỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹý]"
    r"|^Biển\b|^Bien\b|^Đường\b",
    re.IGNORECASE,
)


def looks_vietnamese(text):
    return bool(VIETNAMESE_HINT.search(text or ""))


def split_bilingual(raw):
    text = (raw or "").strip()
    if not text:
        return "", ""

    markers = []
    english = re.search(r"English\s*:", text, re.IGNORECASE)
    vietnamese = re.search(r"(Tiếng\s*Việt|Tieng\s*Viet|Vietnamese)\s*:", text, re.IGNORECASE)
    if english:
        markers.append(("en", english.start(), english.end()))
    if vietnamese:
        markers.append(("vi", vietnamese.start(), vietnamese.end()))
    markers.sort(key=lambda marker: marker[1])

    if not markers:
        return (text, "") if looks_vietnamese(text) else ("", text)

    names = {"vi": "", "en": ""}
    for index, marker in enumerate(markers):
        kind, _, end = marker
        stop = markers[index + 1][1] if index + 1 < len(markers) else len(text)
        value = text[end:stop].strip(" \t\r\n–—-:.,;")
        if not names[kind]:
            names[kind] = value

    if not names["vi"] and not names["en"]:
        head = text[: markers[0][1]].strip()
        return (head, "") if looks_vietnamese(head) else ("", head)

    return names["vi"], names["en"]


def meta_value(extmetadata, key):
    item = (extmetadata or {}).get(key) or {}
    return item.get("value") or ""


def parse_title(title):
    file_name = re.sub(r"^File:", "", title)
    rest = re.sub(r"\.svg$", "", file_name, flags=re.IGNORECASE)
    rest = re.sub(r"^Vietnam\s+road\s+sign\s*", "", rest, flags=re.IGNORECASE).strip()

    code = rest
    qcvn = ""

    parenthesised = re.match(r"^(.*?)\s*\(([^)]*)\)\s*$", rest)
    if parenthesised:
        code = parenthesised.group(1).strip()
        qcvn = parenthesised.group(2).strip()
    else:
        bare = re.match(r"^(.*?)[\s_]+(QCVN.*)$", rest, re.IGNORECASE)
        if bare:
            code = bare.group(1).strip()
            qcvn = bare.group(2).strip()

    worded = re.match(r"^(?:Biển|Bien)\s+(?:báo\s+|bao\s+)?([0-9]+[a-zA-Z]?)", code, re.IGNORECASE)
    if worded:
        code = worded.group(1)

    return file_name, code or rest, qcvn


def group_from_categories(categories):
    relevant = [
        category.lower()
        for category in categories
        if "vietnam" in category.lower() or "việt nam" in category.lower()
    ]
    for keys, label in GROUP_RULES:
        if any(any(key in category for key in keys) for category in relevant):
            return label
    return ""


def group_from_prefix(code):
    upper = (code or "").upper()
    for prefix, label in PREFIX_RULES:
        if upper.startswith(prefix):
            return label
    return "Khác"


def commons_page(title):
    return "https://commons.wikimedia.org/wiki/" + title.replace(" ", "_")


def build_record(page, index):
    title = page["title"]
    info = (page.get("imageinfo") or [{}])[0]
    extmetadata = info.get("extmetadata") or {}
    file_name, code, qcvn = parse_title(title)

    description_raw = strip_html(meta_value(extmetadata, "ImageDescription"))
    name_vi, name_en = split_bilingual(description_raw)

    if not re.search(r"[0-9]", code):
        numbered = re.search(
            r"Số hiệu biển báo\s*:\s*([0-9]+[A-Za-z]?(?:[-.][0-9]+)?)",
            description_raw,
            re.IGNORECASE,
        )
        if numbered:
            code = numbered.group(1)

    categories = [category.get("title", "") for category in page.get("categories", [])]
    group = group_from_categories(categories) or group_from_prefix(code)

    return {
        "stt": index + 1,
        "ma_bien": code,
        "ma_qcvn": qcvn,
        "ten_tieng_viet": name_vi,
        "ten_tieng_anh": name_en,
        "nhom": group,
        "the_loai_commons": " | ".join(
            category for category in categories if "road sign" in category.lower()
        ),
        "mo_ta_goc": description_raw,
        "ten_tep": file_name,
        "duong_dan_trong_zip": "svg/" + file_name,
        "trang_commons": commons_page(title),
        "url_svg": info.get("url", ""),
        "giay_phep": strip_html(meta_value(extmetadata, "LicenseShortName")),
        "tac_gia": strip_html(meta_value(extmetadata, "Artist")),
        "ngay": strip_html(meta_value(extmetadata, "DateTimeOriginal")),
        "kich_thuoc_byte": info.get("size", 0),
        "loi": "",
    }


def download_svg(record):
    """Tải một tệp SVG.

    upload.wikimedia.org chặn (HTTP 429) khi bị gọi quá nhanh, nên phải tải
    lần lượt, chờ giữa các tệp và tôn trọng header Retry-After.
    """
    url = record["url_svg"]
    if not url:
        record["loi"] = "không có URL"
        return False

    destination = os.path.join(SVG_DIR, record["ten_tep"])
    for attempt in range(6):
        try:
            request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(request, timeout=120) as response:
                data = response.read()
            with open(destination, "wb") as handle:
                handle.write(data)
            record["loi"] = ""
            return True
        except urllib.error.HTTPError as exc:
            record["loi"] = str(exc)
            if exc.code == 429:
                retry_after = exc.headers.get("Retry-After") if exc.headers else None
                wait = int(retry_after) if retry_after and retry_after.isdigit() else 8 * (attempt + 1)
                wait = min(wait, 90)
            else:
                wait = 2 * (attempt + 1)
            log("    chờ %ds (%s)" % (wait, record["ten_tep"]))
            time.sleep(wait)
        except Exception as exc:  # noqa: BLE001
            record["loi"] = str(exc)
            time.sleep(2 * (attempt + 1))

    return False


CSV_COLUMNS = (
    ("stt", "STT"),
    ("ma_bien", "Mã biển"),
    ("ma_qcvn", "QCVN"),
    ("ten_tieng_viet", "Tên tiếng Việt"),
    ("ten_tieng_anh", "Tên tiếng Anh"),
    ("nhom", "Nhóm"),
    ("ten_tep", "Tên tệp"),
    ("duong_dan_trong_zip", "Đường dẫn trong ZIP"),
    ("url_svg", "URL SVG"),
    ("trang_commons", "Trang Commons"),
    ("giay_phep", "Giấy phép"),
    ("tac_gia", "Tác giả"),
    ("ngay", "Ngày"),
    ("kich_thuoc_byte", "Kích thước (byte)"),
    ("mo_ta_goc", "Mô tả gốc (Commons)"),
    ("loi", "Lỗi tải (nếu có)"),
)


def write_json(records):
    payload = {
        "tieu_de": "Biển báo giao thông Việt Nam (định dạng SVG)",
        "mo_ta": "Hình ảnh biển báo giao thông Việt Nam dạng SVG kèm mô tả, lấy từ Wikimedia Commons.",
        "nguon": "Wikimedia Commons – " + ROOT_CATEGORY,
        "nguon_url": "https://commons.wikimedia.org/wiki/Category:SVG_road_signs_in_Vietnam",
        "quy_chuan_tham_chieu": "QCVN 41:2019/BGTVT (và các bản QCVN 41:2016/BGTVT, QCVN 41:2024/BGTVT)",
        "tong_so": len(records),
        "so_loi": sum(1 for record in records if record["loi"]),
        "xuat_luc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "ghi_chu_giay_phep": (
            "Mỗi tệp có giấy phép riêng, xem trường giay_phep; "
            "phần lớn là CC BY-SA 4.0 hoặc PD Vietnam Government."
        ),
        "bien_bao": records,
    }
    with open(JSON_PATH, "w", encoding="utf-8") as handle:
        json.dump(payload, handle, ensure_ascii=False, indent=2)


def write_csv(records):
    with open(CSV_PATH, "w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.writer(handle, quoting=csv.QUOTE_ALL)
        writer.writerow([label for _, label in CSV_COLUMNS])
        for record in records:
            writer.writerow([record.get(key, "") for key, _ in CSV_COLUMNS])


def write_links(records):
    lines = [
        "DANH SÁCH LIÊN KẾT TẢI TRỰC TIẾP – BIỂN BÁO GIAO THÔNG VIỆT NAM (SVG)",
        "Nguồn: Wikimedia Commons – " + ROOT_CATEGORY,
        "Xuất lúc: " + time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "Số tệp: %d" % len(records),
        "",
    ]
    for record in records:
        label = record["ma_bien"] or record["ten_tep"]
        lines.append("%s – %s: %s" % (label, record["ten_tieng_viet"], record["url_svg"]))
    with open(TXT_PATH, "w", encoding="utf-8") as handle:
        handle.write("\n".join(lines) + "\n")


def write_readme(records, downloaded):
    failed = sum(1 for record in records if record["loi"])
    text = "\n".join(
        [
            "BIỂN BÁO GIAO THÔNG VIỆT NAM – GÓI SVG + MÔ TẢ",
            "",
            "Nguồn: Wikimedia Commons – " + ROOT_CATEGORY,
            "Xuất lúc: " + time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "Số tệp SVG: %d (đã tải: %d, lỗi: %d)" % (len(records), downloaded, failed),
            "",
            "Nội dung:",
            "  svg/                                 toàn bộ hình ảnh .svg",
            "  %s.json   mô tả dạng JSON" % ZIP_PREFIX,
            "  %s.csv    mô tả dạng CSV (UTF-8, mở bằng Excel/Numbers)" % ZIP_PREFIX,
            "  lien-ket-svg-viet-nam.txt            danh sách liên kết tải trực tiếp",
            "",
            "Mỗi tệp có giấy phép riêng (trường giay_phep trong JSON/CSV):",
            "phần lớn là CC BY-SA 4.0 hoặc PD Vietnam Government.",
            "Vui lòng giữ ghi công tác giả và giấy phép khi dùng lại.",
        ]
    )
    with open(README_PATH, "w", encoding="utf-8") as handle:
        handle.write(text + "\n")


def write_zip(records):
    with zipfile.ZipFile(ZIP_PATH, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.write(README_PATH, "README.txt")
        archive.write(JSON_PATH, ZIP_PREFIX + ".json")
        archive.write(CSV_PATH, ZIP_PREFIX + ".csv")
        archive.write(TXT_PATH, "lien-ket-svg-viet-nam.txt")
        for record in records:
            path = os.path.join(SVG_DIR, record["ten_tep"])
            if os.path.exists(path):
                archive.write(path, record["duong_dan_trong_zip"])


def main():
    os.makedirs(SVG_DIR, exist_ok=True)

    log("Đang lấy danh sách tệp…")
    titles = collect_titles()
    if not titles:
        raise RuntimeError("Không tìm thấy tệp SVG nào")
    log("Tổng số tệp: %d" % len(titles))

    log("Đang lấy mô tả…")
    pages = fetch_metadata(titles)
    records = [build_record(pages[title], index) for index, title in enumerate(titles) if title in pages]
    log("Đã dựng %d bản ghi" % len(records))

    log("Đang tải SVG (lần lượt để tránh bị Wikimedia chặn 429)…")
    pending = list(records)
    for pass_index in range(PASSES):
        failed = []
        total = len(pending)
        for index, record in enumerate(pending, 1):
            if not download_svg(record):
                failed.append(record)
            if index % 25 == 0 or index == total:
                log("Vòng %d: đã tải %d/%d…" % (pass_index + 1, index, total))
            time.sleep(REQUEST_DELAY)

        log(
            "Vòng %d: xong %d/%d, lỗi %d"
            % (pass_index + 1, total - len(failed), total, len(failed))
        )
        if not failed:
            break
        if pass_index + 1 < PASSES:
            log("Chờ 45 giây rồi thử lại %d tệp còn lỗi…" % len(failed))
            time.sleep(45)
            pending = failed

    downloaded = sum(1 for record in records if not record["loi"])
    failed = [record for record in records if record["loi"]]
    log("Tải xong %d tệp, lỗi %d tệp" % (downloaded, len(failed)))
    for record in failed[:20]:
        log("  lỗi: %s – %s" % (record["ten_tep"], record["loi"]))

    write_json(records)
    write_csv(records)
    write_links(records)
    write_readme(records, downloaded)
    write_zip(records)

    log("Đã tạo %s (%.1f MB)" % (ZIP_PATH, os.path.getsize(ZIP_PATH) / 1048576))
    if failed:
        log("CẢNH BÁO: %d tệp không tải được" % len(failed))


if __name__ == "__main__":
    try:
        main()
    except Exception as error:  # noqa: BLE001
        print("LỖI: %s" % error, file=sys.stderr, flush=True)
        raise
