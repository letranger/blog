#!/usr/bin/env python3
"""把 Hexo 的 Markdown 文章轉成 org：md2org.py 來源.md 輸出資料夾"""
import re, subprocess, sys, pathlib
src, out = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
text = src.read_text(encoding="utf-8")
m = re.match(r"---\n(.*?)\n---\n(.*)", text, re.S)
fm, body = m.group(1), m.group(2)
def field(k):
    r = re.search(rf"^{k}:[ \t]*(.*)$", fm, re.M)
    return r.group(1).strip() if r else ""
tags = [t.strip() for t in field("tags").strip("[]").split(",") if t.strip()]
org = subprocess.run(["pandoc", "-f", "markdown+hard_line_breaks", "-t", "org", "--wrap=none"],
                     input=body, capture_output=True, text=True, check=True).stdout
org = org.replace("[[/images/", "[[file:../images/")
head = [f"#+TITLE: {field('title')}", f"#+DATE: {field('date')[:10]}",
        f"#+CATEGORY: {field('categories') or '未分類'}"]
if tags:
    head.append("#+FILETAGS: :" + ":".join(t.replace(" ", "_") for t in tags) + ":")
(out / (src.stem + ".org")).write_text("\n".join(head) + "\n\n" + org, encoding="utf-8")
print("OK", src.stem)
