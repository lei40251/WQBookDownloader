#!/usr/bin/env python3
"""从截图目录生成带目录的 PDF，支持 JPEG 压缩与自定义开本。

用法:
  python make_pdf.py <图片目录> <输出PDF> <目录JSON> [--format 185x260|a4|a5|16k|32k|source] [--quality 85]
"""
import argparse
import json
import os
import sys

import pymupdf

FORMATS = {
    "185x260": (185, 260),
    "16k": (185, 260),
    "a4": (210, 297),
    "a5": (148, 210),
    "32k": (130, 184),
}


def page_size(fmt, first_width, first_height, quality):
    if fmt == "source":
        return (first_width / 300 * 72, first_height / 300 * 72)
    w_mm, h_mm = FORMATS.get(fmt, FORMATS["185x260"])
    return (w_mm / 25.4 * 72, h_mm / 25.4 * 72)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("images_dir")
    ap.add_argument("output")
    ap.add_argument("catalog")
    ap.add_argument("--format", default="185x260")
    ap.add_argument("--quality", type=int, default=85)
    args = ap.parse_args()

    entries = []
    for f in os.listdir(args.images_dir):
        if f.lower().endswith((".png", ".jpg", ".jpeg")):
            digits = "".join(c for c in os.path.splitext(f)[0] if c.isdigit())
            if digits:
                entries.append((int(digits), f))
    entries.sort()
    if not entries:
        print("ERROR: no images found", file=sys.stderr)
        sys.exit(1)

    doc = pymupdf.open()
    first_pix = pymupdf.Pixmap(os.path.join(args.images_dir, entries[0][1]))
    pw, ph = page_size(args.format, first_pix.width, first_pix.height, args.quality)

    total_jpeg = 0
    for n, f in entries:
        pix = pymupdf.Pixmap(os.path.join(args.images_dir, f))
        if pix.n - pix.alpha > 3:
            pix = pymupdf.Pixmap(pymupdf.csRGB, pix)
        jpg = pix.tobytes("jpeg", jpg_quality=args.quality)
        total_jpeg += len(jpg)
        page = doc.new_page(width=pw, height=ph)
        page.insert_image(page.rect, stream=jpg, keep_proportion=True)

    # 添加目录（pnum 直接对应 PDF 页码）
    if os.path.exists(args.catalog):
        with open(args.catalog, "r", encoding="utf-8") as fp:
            catalog = json.load(fp)

        def flatten(items):
            out = []
            for it in items or []:
                out.append([1, it.get("label", ""), int(it.get("pnum", 1))])
                if not it.get("isLeaf") and it.get("children"):
                    out.extend(flatten(it["children"]))
            return out

        toc = flatten(catalog.get("data", []))
        if toc:
            doc.set_toc(toc)

    doc.save(args.output, garbage=4, deflate=True)
    doc.close()
    print("PDF: {} pages, {:.1f} MB (format={}, quality={})".format(
        len(entries), total_jpeg / 1024 / 1024, args.format, args.quality
    ))


if __name__ == "__main__":
    main()
