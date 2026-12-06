#!/usr/bin/env python3
"""用 WordPress 的匯出檔，把搬到 Hexo 時被壓成一長行的文章救回原本的斷行。

用法：
    python3 tools/wp_linebreaks.py . 匯出檔1.xml [匯出檔2.xml ...]          只報告，不改檔
    python3 tools/wp_linebreaks.py . 匯出檔1.xml [匯出檔2.xml ...] --write  實際改寫

做法：以「同一天或同標題、而且內文文字幾乎相同」為準，替 posts/*.org 找到 WordPress 的原文；
原文的行數比較多的才處理，把內文換成由原文重新轉出的版本（檔頭不動）。
文字對不起來、圖片數量會變少、或原文用表格排版的文章一律不動，只列出來。
改寫前的檔案會備份到 _before-linebreak-fix/。
"""
import difflib, re, shutil, subprocess, sys
import xml.etree.ElementTree as ET
from pathlib import Path
from urllib.parse import urlparse, unquote

args = [a for a in sys.argv[1:] if not a.startswith("--")]
write = "--write" in sys.argv
root, xmls = Path(args[0]), args[1:]
posts, images = root / "posts", root / "images"
local_images = {p.name.lower(): p.name for p in images.iterdir() if p.is_file()}

BLOCK = r"(?:p|div|ul|ol|li|table|thead|tbody|tr|td|th|blockquote|pre|h[1-6]|hr|dl|dt|dd|center|object|embed)"


def child(it, tag, ns=None):
    for c in it:
        if (c.tag == tag or c.tag.endswith("}" + tag)) and (not ns or ns in c.tag):
            return c.text or ""
    return ""


def load(xml):
    text = Path(xml).read_text(encoding="utf-8", errors="replace")
    text = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", "", text)
    out = []
    for it in ET.fromstring(text).findall("./channel/item"):
        if child(it, "post_type") == "post":
            out.append({"title": child(it, "title").strip(),
                        "date": child(it, "post_date")[:10],
                        "html": child(it, "encoded", "content")})
    return out


def autop(html):
    """WordPress 顯示文章時的規則：空行分段、單一換行就是斷行。"""
    html = html.replace("\r\n", "\n").replace("\r", "\n")
    html = re.sub(r"\[/?caption[^\]]*\]", "", html)
    pres = []

    def keep(m):
        pres.append(m.group(0))
        return f"\n\n<!--PRE{len(pres) - 1}-->\n\n"
    html = re.sub(r"(?is)<pre\b.*?</pre>", keep, html)
    chunks = []
    for chunk in re.split(r"\n\s*\n", html):
        chunk = chunk.strip("\n")
        if not chunk.strip():
            continue
        if chunk.startswith("<!--PRE"):
            chunks.append(chunk)
            continue
        chunk = re.sub(r"(?i)(?<!<br>)(?<!<br/>)(?<!<br />)\n", "<br />\n", chunk)   # 原文已經有 <br> 的行不重複加
        # 區塊標籤的前後不需要斷行
        chunk = re.sub(rf"(?i)(</?{BLOCK}\b[^>]*>)\s*<br />", r"\1", chunk)
        chunk = re.sub(rf"(?i)<br />(\s*</?{BLOCK}\b)", r"\1", chunk)
        chunks.append(chunk if re.match(rf"(?i)\s*<{BLOCK}\b", chunk) else f"<p>{chunk}</p>")
    html = "\n\n".join(chunks)
    return re.sub(r"<!--PRE(\d+)-->", lambda m: pres[int(m.group(1))], html)


def local_name(url):
    """網址對應到本機 images/ 裡的檔名（也試試去掉縮圖尺寸的原圖），找不到回傳 None。"""
    name = Path(unquote(urlparse(url).path)).name.lower()
    for n in (name, re.sub(r"-\d+x\d+(?=\.\w+$)", "", name), name.replace(".thumbnail", "")):
        if n in local_images:
            return local_images[n]
    return None


def localize(html):
    """圖片若本機 images/ 有同名檔，就改用本機的；包著圖片的連結拿掉，只留圖片。"""
    def unwrap(m):
        href, img = m.group(1), m.group(2)
        if local_name(href):                       # 連結指向原尺寸的圖，本機有就用它
            img = re.sub(r'(\bsrc=["\'])[^"\']+', lambda s: s.group(1) + href, img)
        return img
    html = re.sub(r'(?is)<a\b[^>]*?\bhref=["\']([^"\']+)["\'][^>]*>\s*(<img\b[^>]*>)\s*</a>', unwrap, html)

    def fix(m):
        name = local_name(m.group(2))
        return m.group(1) + ("../images/" + name if name else m.group(2)) + m.group(3)
    return re.sub(r'(<img\b[^>]*?\bsrc=["\'])([^"\']+)(["\'])', fix, html)


IMG = r"\[\[((?:file:|https?:)[^]\[]+\.(?:jpe?g|png|gif))\]\]"


def reuse_images(new, old):
    """原文的圖片網址對不到本機檔案時，如果新舊兩版的圖片張數一樣，就照順序沿用目前這版的圖片。"""
    a, b = re.findall(IMG, new, re.I), re.findall(IMG, old, re.I)
    if len(a) != len(b) or all(x.startswith("file:") for x in a):
        return new
    it = iter(b)
    return re.sub(IMG, lambda m: "[[" + next(it) + "]]", new, flags=re.I)


def to_org(html):
    org = subprocess.run(["pandoc", "-f", "html", "-t", "org", "--wrap=none"],
                         input=localize(autop(html)), capture_output=True, text=True, check=True).stdout
    org = re.sub(r"\[\[\.\./images/", "[[file:../images/", org)
    # 連續的空白斷行（原文用好幾個 <br> 隔開）收成一個空行，也就是另起一段
    org = re.sub(r"(?m)\\\\\n(?:[ \t]*\\\\\n)+", "\n\n", org)
    org = re.sub(r"(?m)^[ \t]*\\\\\n", "\n", org)
    org = re.sub(r"\n{3,}", "\n\n", org)
    return org


def plain(s):
    """只留文字，拿來比對兩個版本是不是同一篇。"""
    s = re.sub(r"(?s)<[^>]+>", "", s)
    s = re.sub(r"\[\[[^]]*\]\[(?:file:|https?:)[^]]*\]\]", "", s)      # 包著連結的圖片
    s = re.sub(r"\[\[[^]]*\]\[([^]]*)\]\]", r"\1", s)
    s = re.sub(r"\[\[[^]]*\]\]", "", s)
    s = re.sub(r"(?m)^[ \t]*#\+.*$", "", s)
    s = re.sub(r"&[a-z]+;|&#\d+;", "", s)
    return re.sub(r"[\W_]+", "", s)


def lines(s):
    return sum(1 for l in s.splitlines() if l.strip())


def n_images(org):
    """內文裡不同圖片的張數（同一張圖又當連結又當圖片只算一次）。"""
    return len({m.lower() for m in re.findall(r"file:\.\./images/([^]\[]+\.(?:jpe?g|png|gif))", org, re.I)})


def key(title):
    return re.sub(r"[\W_]+", "", title).lower()


# 候選原文：同一天的，或標題相同的（有些文章搬家時日期被改過）
by_date, by_title = {}, {}
for x in xmls:
    for p in load(x):
        by_date.setdefault(p["date"], []).append(p)
        by_title.setdefault(key(p["title"]), []).append(p)

fixed, nomatch, kept, risky = [], [], 0, []
for f in sorted(posts.glob("*.org")):
    text = f.read_text(encoding="utf-8")
    m = re.match(r"((?:#\+[^\n]*\n)+)\n*(.*)", text, re.S)
    head, body = m.group(1), m.group(2)
    date = re.search(r"(?m)^#\+DATE:[ \t]*(\S+)", head).group(1)[:10]
    title = re.search(r"(?m)^#\+TITLE:[ \t]*(.*)$", head).group(1)
    mine = plain(body)
    best, score = None, 0.0
    for p in by_date.get(date, []) + by_title.get(key(title), []):
        theirs = plain(p["html"])
        r = 1.0 if mine == theirs else difflib.SequenceMatcher(None, mine, theirs, autojunk=False).ratio()
        if r > score:
            best, score = p, r
    if not best or score < 0.9:
        nomatch.append(f.stem)
        continue
    if best["html"].strip().count("\n") + 1 <= lines(body):
        kept += 1
        continue
    new = reuse_images(to_org(best["html"]), body)
    if lines(new) <= lines(body):
        kept += 1
        continue
    if re.search(r"(?i)<table\b", best["html"]) or n_images(new) < n_images(body) or difflib.SequenceMatcher(None, mine, plain(new), autojunk=False).ratio() < 0.9:
        risky.append(f.stem)
        continue
    fixed.append((f.stem, lines(body), lines(new)))
    if write:
        backup = root / "_before-linebreak-fix"
        backup.mkdir(exist_ok=True)
        if not (backup / f.name).exists():
            shutil.copy2(f, backup / f.name)
        f.write_text(head + "\n" + new, encoding="utf-8")

print(("已改寫" if write else "可以救回斷行") + f"：{len(fixed)} 篇")
for name, a, b in fixed:
    print(f"  {name}：{a} 行 → {b} 行")
print(f"斷行本來就在、不需要處理：{kept} 篇")
print(f"轉換後內容對不上，沒有動：{len(risky)} 篇", risky)
print(f"匯出檔裡找不到原文：{len(nomatch)} 篇", nomatch)
