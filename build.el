;;; build.el --- 把 posts/*.org 發佈成部落格  -*- lexical-binding: t -*-
;;
;; 用法（在這個資料夾裡執行）：
;;   emacs -Q --batch -l build.el
;;
;; 會做五件事：
;;   1. 讀 posts/ 裡每篇文章的 #+TITLE、#+DATE、#+CATEGORY、#+FILETAGS
;;   2. 產生 index.org（時間軸）、archive.org（月曆）、categories.org、tags.org
;;      （自動產生，不要手改）
;;   3. 把所有 org 匯出成 HTML，每一頁都嵌入同一條左側圖示導覽列
;;   4. 替每篇文章的第一張圖產生小尺寸縮圖（images/thumbs/），列表頁用它
;;   5. 刪掉 posts/ 裡已經沒有對應 .org 的舊 .html、以及沒用到的縮圖
;;      （所以要刪文章，只要刪掉 posts/ 裡那篇 .org 再重建就好）
;;
;; 版面參考 Day One Classic：樣式在 css/blog.css。

(let ((b (car (last (file-expand-wildcards
                     (expand-file-name (concat "~/.emacs.d/.local/straight/build-" emacs-version)) t)))))
  (when b (dolist (p '("org" "htmlize")) (add-to-list 'load-path (expand-file-name p b)))))
(require 'org) (require 'ox-html) (require 'htmlize nil t)
(require 'calendar) (require 'seq) (require 'subr-x) (require 'url-util)

;;; ---------- 網站設定 ----------
(defvar blog/title "異鄉人")
(defvar blog/subtitle "Man is the only creature who refuses to be what he is.")
(defvar blog/title-latin "L’Étranger" "首頁刊頭上，站名底下那行法文。")
(defvar blog/author "Letranger")
(defvar blog/excerpt-length 80 "時間軸與月曆預覽的摘要字數。")
(defvar blog/thumb-size 400 "縮圖的長邊像素。卡片約 160px 寬，留兩倍給高解析度螢幕。")

(defvar blog/root (file-name-directory (or load-file-name buffer-file-name)))
(defvar blog/current nil "正在匯出的文章資料。")

(setq make-backup-files nil
      org-html-validation-link nil
      org-html-htmlize-output-type 'css
      org-export-with-sub-superscripts '{}
      org-export-with-section-numbers nil
      org-html-with-latex 'verbatim
      org-export-with-latex 'verbatim            ; 部落格沒有數學式；關掉才不會把 $、\ 開頭的文字當成 LaTeX
      org-export-with-author nil
      org-export-with-date nil
      org-export-time-stamp-file nil
      org-export-default-language "zh-TW"
      org-html-postamble nil)

;; 中文旁邊的 *粗體*、=程式碼= 也能辨識（和講義的匯出設定相同）
(setq org-emphasis-regexp-components
      '("-[:multibyte:][:space:]('\"{" "-[:multibyte:][:space:].,:!?;'\")}\\[" " \t\r\n,\"" "." 1))
(org-set-emph-re 'org-emphasis-regexp-components org-emphasis-regexp-components)

;;; ---------- 讀文章 ----------
(defun blog/keyword (name)
  (save-excursion
    (goto-char (point-min))
    (let ((case-fold-search t))
      (when (re-search-forward (format "^#\\+%s:[ \t]*\\(.*\\)$" name) nil t)
        (string-trim (match-string-no-properties 1))))))

(defun blog/excerpt ()
  "目前 buffer 內文開頭的純文字摘要。"
  (let ((s (buffer-string)))
    (dolist (r '(("^[ \t]*#\\+begin_export\\(?:.\\|\n\\)*?#\\+end_export" . "") ; 內嵌的 HTML 區塊
                 ("@@[a-z]+:[^@]*@@" . "")                      ; 行內的 HTML
                 ("^[ \t]*\\(#\\|:[A-Za-z_]+:\\).*$" . "")      ; 關鍵字、註解、區塊標記、屬性
                 ("^\\*+ " . "")                              ; 標題的星號
                 ("\\[\\[[^]]*\\]\\[\\([^]]*\\)\\]\\]" . "\\1")   ; [[連結][文字]] 留文字
                 ("\\[\\[[^]]*\\]\\]" . "")                    ; 圖片與裸連結
                 ("\\\\\\\\" . "")                            ; 行尾的強制換行
                 ("[ \t\n\r]+" . " ")))
      (setq s (replace-regexp-in-string (car r) (cdr r) s)))
    (setq s (string-trim s))
    (if (> (length s) blog/excerpt-length)
        (concat (substring s 0 blog/excerpt-length) "…")
      s)))

(defun blog/first-image ()
  "目前 buffer 第一張圖片相對於網站根目錄的路徑，沒有就回傳 nil。"
  (save-excursion
    (goto-char (point-min))
    (let ((case-fold-search t))
      (when (re-search-forward
             "\\[\\[file:\\.\\./\\([^]]+\\.\\(?:jpe?g\\|png\\|gif\\|webp\\)\\)\\]" nil t)
        (let ((img (match-string-no-properties 1)))
          ;; 檔案不在的圖不拿來當縮圖，免得列表上出現破圖
          (and (file-exists-p (expand-file-name img blog/root)) img))))))

(defun blog/thumb (img)
  "替 IMG（相對於網站根目錄的圖片路徑）準備縮圖，回傳縮圖的路徑。
縮圖放在 images/thumbs/，已經有而且比原圖新就不重做。
用 macOS 內建的 sips 縮小。沒有 sips（不是在 Mac 上）就直接用原圖；
有 sips 卻做不出來，表示圖檔本身壞了，回傳 nil，列表上就當這篇沒有圖。"
  (let* ((src (expand-file-name img blog/root))
         (rel (concat "images/thumbs/" (file-name-nondirectory img) ".jpg"))
         (dst (expand-file-name rel blog/root)))
    (make-directory (file-name-directory dst) t)
    (when (or (not (file-exists-p dst)) (file-newer-than-file-p src dst))
      (ignore-errors
        (call-process "sips" nil nil nil
                      "-Z" (number-to-string blog/thumb-size)
                      "-s" "format" "jpeg" "-s" "formatOptions" "70"
                      src "--out" dst)))
    (cond ((and (file-exists-p dst)
                (> (file-attribute-size (file-attributes dst)) 0))
           rel)
          ((executable-find "sips") nil)
          (t img))))

(defun blog/read-post (file)
  (with-temp-buffer
    (insert-file-contents file)
    (list :file (file-name-nondirectory file)
          :title (or (blog/keyword "TITLE") (file-name-base file))
          :date (or (blog/keyword "DATE") "")
          :category (or (blog/keyword "CATEGORY") "未分類")
          :tags (split-string (or (blog/keyword "FILETAGS") "") ":" t)
          :excerpt (blog/excerpt)
          ;; :image 是文章第一張圖（原圖），:thumb 是列表頁用的小圖
          :image (blog/first-image)
          :thumb (let ((img (blog/first-image))) (and img (blog/thumb img))))))

(defun blog/ymd (p)
  "文章日期拆成 (年 月 日) 三個數字；日期格式不對就回傳 nil。"
  (let ((d (plist-get p :date)))
    (when (string-match "\\`\\([0-9]\\{4\\}\\)-\\([0-9]\\{2\\}\\)-\\([0-9]\\{2\\}\\)" d)
      (mapcar (lambda (i) (string-to-number (match-string i d))) '(1 2 3)))))

(defun blog/weekday (y m d)
  (concat "週" (nth (calendar-day-of-week (list m d y)) '("日" "一" "二" "三" "四" "五" "六"))))

(defun blog/esc (s) (org-html-encode-plain-text (or s "")))

(defun blog/url (path)
  "把檔案路徑變成可以放進 href/src 的網址（保留斜線）。"
  (mapconcat #'url-hexify-string (split-string path "/") "/"))

(defun blog/post-url (p)
  (concat "posts/" (url-hexify-string (file-name-base (plist-get p :file))) ".html"))

(defun blog/posts ()
  "所有文章，新的在前。"
  (sort (mapcar #'blog/read-post
                (directory-files (expand-file-name "posts" blog/root) t "\\.org\\'"))
        (lambda (a b) (string> (plist-get a :date) (plist-get b :date)))))

(defun blog/group (posts key)
  "依 KEY（:category、:tags 或函式）分組，回傳 ((名稱 . 文章們) ...)，文章多的在前。"
  (let (table)
    (dolist (p posts)
      (dolist (k (let ((v (if (functionp key) (funcall key p) (plist-get p key))))
                   (if (listp v) v (list v))))
        (let ((cell (assoc k table)))
          (if cell (setcdr cell (append (cdr cell) (list p)))
            (push (list k p) table)))))
    (nreverse table)))

(defun blog/by-count (groups)
  (sort groups (lambda (a b) (> (length (cdr a)) (length (cdr b))))))

;;; ---------- 自動產生的頁面 ----------
(defun blog/item (p)
  ;; 標題裡的 ] 後面補一個零寬空白，免得和連結結尾的 ]] 黏在一起
  (format "- %s　[[file:posts/%s][%s]]\n" (plist-get p :date) (plist-get p :file)
          (replace-regexp-in-string "\\]" "]\u200b" (plist-get p :title))))

(defun blog/write-page (name title body)
  (with-temp-file (expand-file-name name blog/root)
    (insert "# 這個檔案由 build.el 自動產生，請不要手動修改\n"
            "#+TITLE: " title "\n#+OPTIONS: toc:nil\n\n" body)))

(defun blog/sections (groups prefix)
  (mapconcat (lambda (g)
               (format "* %s（%d）\n:PROPERTIES:\n:CUSTOM_ID: %s%s\n:END:\n%s"
                       (car g) (length (cdr g)) prefix (car g)
                       (mapconcat #'blog/item (cdr g) "")))
             groups "\n"))

;; 首頁：按月分段、每篇左邊是星期與日期的大數字（Day One 的時間軸）
(defun blog/timeline-entry (p)
  (let ((ymd (blog/ymd p)))
    (concat
     "<a class=\"tl-entry\" href=\"" (blog/post-url p) "\">"
     "<span class=\"tl-date\">"
     (if ymd (format "<span class=\"tl-wd\">%s</span><span class=\"tl-day\">%d</span>"
                     (apply #'blog/weekday ymd) (nth 2 ymd))
       "")
     "</span>"
     "<span class=\"tl-body\">"
     "<span class=\"tl-title\">" (blog/esc (plist-get p :title)) "</span>"
     "<span class=\"tl-excerpt\">" (blog/esc (plist-get p :excerpt)) "</span>"
     "<span class=\"tl-meta\">" (blog/esc (plist-get p :category))
     (mapconcat (lambda (tag) (concat " · #" (blog/esc tag))) (plist-get p :tags) "")
     "</span></span>"
     (if (plist-get p :thumb)
         (format "<img class=\"tl-thumb\" src=\"%s\" alt=\"\" loading=\"lazy\" />"
                 (blog/url (plist-get p :thumb)))
       "")
     "</a>\n")))

(defun blog/timeline (posts)
  (let (month)
    (concat
     "#+BEGIN_EXPORT html\n<div class=\"timeline\">\n"
     (mapconcat
      (lambda (p)
        (let* ((ymd (blog/ymd p))
               (m (if ymd (format "%d 年 %d 月" (nth 0 ymd) (nth 1 ymd)) "日期不明")))
          (concat (unless (equal m month)
                    (setq month m)
                    (format "<div class=\"tl-month\">%s</div>\n" m))
                  (blog/timeline-entry p))))
      posts "")
     "</div>\n#+END_EXPORT\n")))

;; 月曆（archive.html）：每一年一張整年月曆，有文章的日子是藍色圓點，滑過會跳出預覽
(defun blog/calendar-month (y m posts)
  (let* ((first (calendar-day-of-week (list m 1 y)))
         (cells (make-list first "<span></span>"))
         (any nil))
    (dotimes (i (calendar-last-day-of-month m y))
      (let* ((d (1+ i))
             (date (format "%04d-%02d-%02d" y m d))
             (hits (seq-filter (lambda (p) (string-prefix-p date (plist-get p :date))) posts))
             (col (% (+ first i) 7)))
        (when hits (setq any t))
        (setq cells
              (append cells
                      (list (if hits
                                (format "<a class=\"has%s\" href=\"%s\">%d<span class=\"pop\">%s</span></a>"
                                        (cond ((< col 2) " pop-l") ((> col 4) " pop-r") (t ""))
                                        (blog/post-url (car hits)) d
                                        (mapconcat (lambda (p)
                                                     (format "<b>%s</b><span>%s</span>"
                                                             (blog/esc (plist-get p :title))
                                                             (blog/esc (plist-get p :excerpt))))
                                                   hits ""))
                              (format "<span>%d</span>" d)))))))
    (format "<div class=\"cal-month%s\"><div class=\"cal-name\">%d 月</div><div class=\"cal-grid\">%s%s</div></div>\n"
            (if any "" " empty") m
            (mapconcat (lambda (w) (format "<span class=\"wd\">%s</span>" w))
                       '("日" "一" "二" "三" "四" "五" "六") "")
            (string-join cells ""))))

(defun blog/calendar-year (year posts)
  (concat "#+BEGIN_EXPORT html\n<div class=\"cal-year\">\n"
          (mapconcat (lambda (m) (blog/calendar-month year m posts)) (number-sequence 1 12) "")
          "</div>\n#+END_EXPORT\n"))

(defun blog/archive (posts)
  (mapconcat (lambda (g)
               (format "* %s（%d）\n:PROPERTIES:\n:CUSTOM_ID: y%s\n:END:\n%s%s"
                       (car g) (length (cdr g)) (car g)
                       (if (string-match-p "\\`[0-9]\\{4\\}\\'" (car g))
                           (blog/calendar-year (string-to-number (car g)) (cdr g))
                         "")
                       (mapconcat #'blog/item (cdr g) "")))
             (blog/group posts (lambda (p) (if (blog/ymd p) (substring (plist-get p :date) 0 4) "日期不明")))
             "\n"))

;; 分類：每個分類一片卡片格，有圖的文章放縮圖，沒圖的放摘要
(defun blog/card (p)
  (concat
   "<a class=\"card\" href=\"" (blog/post-url p) "\">"
   (if (plist-get p :thumb)
       (format "<span class=\"card-img\"><img src=\"%s\" alt=\"\" loading=\"lazy\" /></span>"
               (blog/url (plist-get p :thumb)))
     (concat "<span class=\"card-text\">" (blog/esc (plist-get p :excerpt)) "</span>"))
   "<span class=\"card-title\">" (blog/esc (plist-get p :title)) "</span>"
   "<span class=\"card-date\">" (blog/esc (plist-get p :date)) "</span>"
   "</a>\n"))

(defun blog/category-grid (posts)
  (let ((groups (blog/by-count (blog/group posts :category))))
    (concat
     ;; 頁首的分類捷徑
     "#+BEGIN_EXPORT html\n<nav class=\"cat-nav\">\n"
     (mapconcat (lambda (g)
                  (format "<a href=\"#cat-%s\">%s <span>%d</span></a>"
                          (blog/esc (car g)) (blog/esc (car g)) (length (cdr g))))
                groups "\n")
     "\n</nav>\n#+END_EXPORT\n\n"
     (mapconcat (lambda (g)
                  (format "* %s（%d）\n:PROPERTIES:\n:CUSTOM_ID: cat-%s\n:END:\n#+BEGIN_EXPORT html\n<div class=\"grid\">\n%s</div>\n#+END_EXPORT\n"
                          (car g) (length (cdr g)) (car g)
                          (mapconcat #'blog/card (cdr g) "")))
                groups "\n"))))

;; 標籤：頁首一排依篇數排序的標籤，點了才顯示那個標籤的文章卡片
(defvar blog/tag-min 3 "用過這麼多次以上的標籤才直接列在頁首，其餘收進「其他標籤」。")

(defun blog/tag-chip (g)
  (format "<a href=\"#tag-%s\">%s <span>%d</span></a>"
          (blog/esc (car g)) (blog/esc (car g)) (length (cdr g))))

(defun blog/tag-grid (posts)
  (let* ((groups (blog/by-count (blog/group posts :tags)))
         (main (seq-filter (lambda (g) (>= (length (cdr g)) blog/tag-min)) groups))
         (rest (seq-remove (lambda (g) (>= (length (cdr g)) blog/tag-min)) groups)))
    (concat
     "#+BEGIN_EXPORT html\n<nav class=\"cat-nav tag-nav\">\n"
     (mapconcat #'blog/tag-chip main "\n")
     "\n</nav>\n"
     (if rest
         (concat (format "<details class=\"more-tags\"><summary>其他標籤（%d）</summary>\n<nav class=\"cat-nav tag-nav\">\n"
                         (length rest))
                 (mapconcat #'blog/tag-chip rest "\n")
                 "\n</nav></details>\n")
       "")
     "<p class=\"tag-hint\">點一個標籤，看那個標籤的文章。</p>\n"
     ;; 讓目前選到的標籤變藍；選到收在「其他標籤」裡的就自動展開
     "<script>(function(){function mark(){var h=decodeURIComponent(location.hash);"
     "document.querySelectorAll('.tag-nav a').forEach(function(a){"
     "var on=decodeURIComponent(a.getAttribute('href'))===h;a.classList.toggle('on',on);"
     "if(on){var d=a.closest('details');if(d)d.open=true;}});}"
     "addEventListener('hashchange',mark);mark();})();</script>\n"
     "#+END_EXPORT\n\n"
     (mapconcat (lambda (g)
                  (format "* %s（%d）\n:PROPERTIES:\n:CUSTOM_ID: tag-%s\n:END:\n#+BEGIN_EXPORT html\n<div class=\"grid\">\n%s</div>\n#+END_EXPORT\n"
                          (car g) (length (cdr g)) (car g)
                          (mapconcat #'blog/card (cdr g) "")))
                groups "\n"))))

;; 首頁刊頭：站名一個字一個字包起來，樣式表才能讓它們依序浮現
(defun blog/masthead ()
  (concat
   "#+BEGIN_EXPORT html\n<header class=\"masthead\">\n"
   "<div class=\"mast-zh\" aria-label=\"" (blog/esc blog/title) "\">"
   (mapconcat (lambda (ch) (format "<span aria-hidden=\"true\">%s</span>" (blog/esc (string ch))))
              blog/title "")
   "</div>\n"
   "<div class=\"mast-rule\"></div>\n"
   "<div class=\"mast-latin\">" (blog/esc blog/title-latin) "</div>\n"
   "<p class=\"mast-quote\">" (blog/esc blog/subtitle) "</p>\n"
   "</header>\n#+END_EXPORT\n"))

(defun blog/write-pages (posts)
  (blog/write-page "index.org" blog/title
                   (concat (blog/masthead) "\n" (blog/timeline posts)))
  (blog/write-page "archive.org" "月曆" (blog/archive posts))
  (blog/write-page "categories.org" "分類" (blog/category-grid posts))
  (blog/write-page "tags.org" "標籤" (blog/tag-grid posts)))

;;; ---------- 左側導覽列與版面 ----------
(defvar blog/nav
  '(("index.html" "時間軸" "<path d=\"M5 7h14M5 12h14M5 17h14\"/>")
    ("archive.html" "月曆" "<rect x=\"4\" y=\"6\" width=\"16\" height=\"14\" rx=\"2\"/><path d=\"M4 10h16M8 4v4M16 4v4\"/>")
    ("categories.html" "分類" "<path d=\"M4 7a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z\"/>")
    ("tags.html" "標籤" "<path d=\"M4 5h7l9 9-7 7-9-9z\"/><circle cx=\"8.5\" cy=\"9.5\" r=\"1.2\"/>"))
  "導覽列項目：(頁面 名稱 圖示的 SVG 路徑)。")

(defun blog/sidebar (up active)
  "左側導覽列的 HTML。UP 是回到網站根目錄的相對路徑（\"\" 或 \"../\"），
ACTIVE 是目前所在的頁面檔名（文章頁為 nil）。"
  (concat
   "<nav class=\"rail\" aria-label=\"" blog/title "\">\n"
   (mapconcat (lambda (x)
                (format "<a href=\"%s%s\" title=\"%s\"%s><svg viewBox=\"0 0 24 24\" aria-hidden=\"true\">%s</svg><span>%s</span></a>"
                        up (nth 0 x) (nth 1 x)
                        (if (equal (nth 0 x) active) " class=\"active\" aria-current=\"page\"" "")
                        (nth 2 x) (nth 1 x)))
              blog/nav "\n")
   "\n</nav>\n"))

(defun blog/head (up kind)
  "KIND 是頁面種類：home、list 或 post，會變成 <html> 上的 class 給 CSS 用。"
  (concat "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n"
          "<link rel=\"stylesheet\" type=\"text/css\" href=\"" up "css/blog.css\" />\n"
          "<script>document.documentElement.className='kind-" kind "';</script>\n"))

(defun blog/post-extras (_backend)
  "在文章開頭加上日期、分類、標籤，結尾加上前後篇連結。"
  (when blog/current
    (let ((p (plist-get blog/current :post))
          (newer (plist-get blog/current :newer))
          (older (plist-get blog/current :older)))
      (goto-char (point-min))
      (while (looking-at "^#") (forward-line 1))
      (insert "#+HTML: <p class=\"post-meta\"><span class=\"date\">"
              (let ((ymd (blog/ymd p)))
                (if ymd (format "%d 年 %d 月 %d 日 %s" (nth 0 ymd) (nth 1 ymd) (nth 2 ymd)
                                (apply #'blog/weekday ymd))
                  (plist-get p :date)))
              "</span> · <a href=\"../categories.html#cat-" (plist-get p :category) "\">" (plist-get p :category) "</a>"
              (mapconcat (lambda (tag) (format " · <a href=\"../tags.html#tag-%s\">#%s</a>" tag tag))
                         (plist-get p :tags) "")
              "</p>\n")
      (goto-char (point-max))
      (insert "\n#+HTML: <nav class=\"post-nav\">"
              (if newer (format "<a class=\"newer\" href=\"%s.html\">← %s</a>"
                                (file-name-base (plist-get newer :file)) (plist-get newer :title)) "<span></span>")
              (if older (format "<a class=\"older\" href=\"%s.html\">%s →</a>"
                                (file-name-base (plist-get older :file)) (plist-get older :title)) "<span></span>")
              "</nav>\n"))))
(add-hook 'org-export-before-processing-functions #'blog/post-extras)

(defun blog/export (file up kind active)
  (let ((org-html-head (blog/head up kind))
        (org-html-head-include-default-style nil)
        (org-html-preamble (lambda (_info) (blog/sidebar up active))))
    (with-current-buffer (find-file-noselect file)
      (org-html-export-to-html)
      (kill-buffer))
    (message "OK %s" (file-relative-name file blog/root))))

;;; ---------- 清掉沒有原稿的舊網頁 ----------
(defun blog/clean-stale-thumbs (posts)
  "刪掉 images/thumbs/ 裡已經沒有文章在用的縮圖。"
  (let ((used (delq nil (mapcar (lambda (p) (plist-get p :thumb)) posts)))
        (dir (expand-file-name "images/thumbs" blog/root)))
    (when (file-directory-p dir)
      (dolist (f (directory-files dir t "\\.jpg\\'"))
        (unless (member (file-relative-name f blog/root) used)
          (delete-file f)
          (message "清掉沒用到的縮圖 %s" (file-relative-name f blog/root)))))))

(defun blog/clean-stale-html ()
  "刪掉 posts/ 裡已經沒有同名 .org 的 .html（文章被刪掉後留下的舊頁面）。
只看 posts/ 這一層，不碰其他資料夾。"
  (dolist (html (directory-files (expand-file-name "posts" blog/root) t "\\.html\\'"))
    (unless (file-exists-p (concat (file-name-sans-extension html) ".org"))
      (delete-file html)
      (message "清掉舊網頁 %s" (file-relative-name html blog/root)))))

;;; ---------- 執行 ----------
(let ((posts (blog/posts)) (i 0))
  (blog/write-pages posts)
  (dolist (page '("index.org" "archive.org" "categories.org" "tags.org"))
    (blog/export (expand-file-name page blog/root) ""
                 (cond ((equal page "index.org") "home")
                       ((equal page "tags.org") "list kind-tags")
                       (t "list"))
                 (concat (file-name-base page) ".html")))
  (dolist (p posts)
    (let ((blog/current (list :post p
                              :newer (and (> i 0) (nth (1- i) posts))
                              :older (nth (1+ i) posts))))
      (blog/export (expand-file-name (plist-get p :file) (expand-file-name "posts" blog/root)) "../" "post" nil))
    (setq i (1+ i)))
  (blog/clean-stale-html)
  (blog/clean-stale-thumbs posts)
  (message "完成：%d 篇文章" (length posts)))
