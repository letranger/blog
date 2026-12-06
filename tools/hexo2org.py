#!/usr/bin/env python3
"""把整個 Hexo 部落格的文章一次轉成 org。

用法：
    python3 tools/hexo2org.py <hexo>/source  .
        第一個參數是 Hexo 的 source 資料夾（裡面有 _posts 和 images），
        第二個參數是 blog-org 資料夾。

- _posts/*.md 用 pandoc 轉成 posts/*.org；_posts/*.org 只改寫檔頭。
- posts/ 裡已經有的同名 org 不會被覆蓋（加 --force 才覆蓋）。
- images/ 裡還沒有的圖片會複製過來。
轉完之後再跑 emacs -Q --batch -l build.el 重建網站。
"""
import re, shutil, subprocess, sys
from pathlib import Path

args = [a for a in sys.argv[1:] if not a.startswith("--")]
force = "--force" in sys.argv
src, out = Path(args[0]), Path(args[1])
posts_out, images_out = out / "posts", out / "images"
posts_out.mkdir(exist_ok=True)
images_out.mkdir(exist_ok=True)


def unquote(v):
    v = v.strip()
    if len(v) >= 2 and v[0] == v[-1] and v[0] in "'\"":
        q = v[0]
        v = v[1:-1]
        v = v.replace("''", "'") if q == "'" else v.replace('\\"', '"')
    return v


def front_matter(text):
    """回傳 ({欄位: 字串或清單}, 內文)。只處理 Hexo 會寫出來的那幾種 YAML。"""
    m = re.match(r"---\r?\n(.*?)\r?\n---\r?\n?(.*)", text, re.S)
    if not m:
        return {}, text
    fm, key = {}, None
    for line in m.group(1).splitlines():
        item = re.match(r"\s*-\s+(.*)$", line)
        kv = re.match(r"([A-Za-z_]+):\s*(.*)$", line)
        if item and key:
            if not isinstance(fm[key], list):
                fm[key] = [fm[key]] if fm[key] else []
            fm[key].append(unquote(item.group(1)))
        elif kv:
            key, v = kv.group(1), kv.group(2).strip()
            if v.startswith("[") and v.endswith("]"):
                fm[key] = [unquote(x) for x in v[1:-1].split(",") if x.strip()]
            else:
                fm[key] = unquote(v)
    return fm, m.group(2)


def as_list(v):
    if isinstance(v, list):
        return [x for x in v if x]
    return [v] if v else []


def header(title, date, categories, tags):
    cats = as_list(categories)
    tags = as_list(tags) + cats[1:]          # build.el 一篇只認一個分類，其餘的當標籤
    seen, uniq = set(), []
    for t in tags:
        t = re.sub(r"[\s:]+", "_", t.strip())
        if t and t not in seen:
            seen.add(t)
            uniq.append(t)
    head = [f"#+TITLE: {title}", f"#+DATE: {str(date)[:10]}",
            f"#+CATEGORY: {cats[0] if cats else '未分類'}"]
    if uniq:
        head.append("#+FILETAGS: :" + ":".join(uniq) + ":")
    return "\n".join(head) + "\n\n"


def fix_images(org):
    org = re.sub(r"\[\[/images/([^]#]+)(?:#[^]]*)?\]", r"[[file:../images/\1]", org)
    # 「圖片外面包著連結」pandoc 會寫成 org 看不懂的巢狀連結，改成只留圖片；
    # 連結指向的原圖或縮圖若本機 images/ 有，就用本機的。
    def unnest(m):
        href, img = m.group(1), m.group(2)
        for url in (href, img):
            name = url.split("?")[0].rsplit("/", 1)[-1]
            for n in (name, re.sub(r"-\d+x\d+(?=\.\w+$)", "", name), name.replace(".thumbnail", "")):
                if (images_out / n).is_file():
                    return f"[[file:../images/{n}]]"
        return f"[[{img}]]"
    return re.sub(r"\[\[([^]\[]+)\]\[\[\[([^]\[]+)\][\u200b]*\]\]\]", unnest, org)


def convert_md(f):
    fm, body = front_matter(f.read_text(encoding="utf-8"))
    org = subprocess.run(
        ["pandoc", "-f", "markdown+hard_line_breaks-tex_math_dollars-superscript-subscript", "-t", "org", "--wrap=none"],
        input=body, capture_output=True, text=True, check=True).stdout
    return header(fm.get("title") or f.stem, fm.get("date", ""),
                  fm.get("categories"), fm.get("tags")) + fix_images(org)


def convert_org(f):
    text = f.read_text(encoding="utf-8")
    kw = {}

    def grab(m):
        kw[m.group(1).upper()] = m.group(2).strip()
        return ""
    text = re.sub(r"(?im)^#\+(TITLE|DATE|CATEGORIES|CATEGORY|TAGS|FILETAGS|OPTIONS|LAYOUT):[ \t]*(.*)\n", grab, text)
    # 舊站的點閱數徽章
    text = re.sub(r"(?is)#\+begin_export html\s*<a href=\"https://hits\.sh.*?#\+end_export\n?", "", text)
    tags = re.split(r"[\s,:]+", kw.get("TAGS") or kw.get("FILETAGS") or "")
    return header(kw.get("TITLE") or f.stem, kw.get("DATE", ""),
                  kw.get("CATEGORIES") or kw.get("CATEGORY"), tags) + fix_images(text.lstrip("\n"))


done = skipped = 0
for f in sorted((src / "_posts").iterdir()):
    if f.suffix not in (".md", ".org"):
        continue
    target = posts_out / (f.stem + ".org")
    if target.exists() and not force:
        skipped += 1
        continue
    try:
        target.write_text(convert_md(f) if f.suffix == ".md" else convert_org(f), encoding="utf-8")
        done += 1
    except Exception as e:                       # 一篇失敗不要拖垮全部
        print("失敗", f.name, e)

copied = 0
for img in sorted((src / "images").iterdir()):
    if img.is_file() and not img.name.startswith(".") and not (images_out / img.name).exists():
        shutil.copy2(img, images_out / img.name)
        copied += 1

print(f"轉換 {done} 篇，略過已存在的 {skipped} 篇，複製圖片 {copied} 張")
