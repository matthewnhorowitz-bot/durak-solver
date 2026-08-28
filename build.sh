#!/bin/sh
# Three builds from one set of sources:
#   durak-solver.html — a complete standalone page; upload this to any web host
#   artifact.html     — a fragment; the Claude Artifact host wraps it in its own
#                       doctype/head/body, so this one must not carry its own
#   test/index.html   — the engine test suite. There is no node on this machine
#                       and the browser is the real target anyway, so the tests
#                       run against the same script the app runs.
set -e
cd "$(dirname "$0")"

ENGINE="parts/b_data.html parts/c_rules.html parts/d_solver.html"
SCRIPTS="$ENGINE parts/e_ui.html parts/f_events.html"

{
  printf '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n'
  printf '<title>Durak Solver — engine tests</title>\n'
  printf '<style>body{font:13px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;'
  printf 'margin:0;padding:20px;background:#12100c;color:#e8e0d2}'
  printf '.ok{color:#63c98b}.fail{color:#f0776a;font-weight:700}.note{color:#9b8f7a}'
  printf 'h1{font-size:15px;margin:0 0 14px}pre{margin:0;white-space:pre-wrap}</style>\n'
  printf '</head>\n<body>\n<h1>Durak Solver — engine tests</h1>\n<pre id="out"></pre>\n'
  cat $ENGINE
  printf '<script src="tests.js"></script>\n'
  printf '</body>\n</html>\n'
} > test/index.html

# The app pages need the UI parts; during engine-only work they may not exist yet.
if [ -f parts/a_shell.html ]; then
  cat parts/a_shell.html $SCRIPTS > artifact.html

  # a_shell.html holds head content (meta, title, style) followed by the app root
  # div, so it gets split at </style> across the document's head and body.
  ICON=$(cat parts/.icon.txt)
  FAVICON=$(cat parts/.favicon.txt)
  {
    printf '<!doctype html>\n<html lang="en">\n<head>\n'
    sed -n '1,/<\/style>/p' parts/a_shell.html
    sed -e "s|__FAVICON__|$FAVICON|g" -e "s|__ICON__|$ICON|g" parts/_doc_meta.html
    printf '</head>\n<body>\n'
    sed -n '/<div id="app">/,$p' parts/a_shell.html
    cat $SCRIPTS
    printf '</body>\n</html>\n'
  } > durak-solver.html

  # GitHub Pages serves index.html as the directory root, so keep a copy under
  # that name — it's what makes the bare URL work without a filename on the end.
  cp durak-solver.html index.html
  BUILT="durak-solver.html artifact.html index.html test/index.html"
else
  BUILT="test/index.html"
fi

for f in $BUILT; do
  echo "built $f ($(wc -c < "$f" | tr -d ' ') bytes)"
done
