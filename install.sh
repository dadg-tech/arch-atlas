#!/usr/bin/env bash
# One-command idempotent installer for DADG Arch Atlas.
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/dadg-tech/arch-atlas/main/install.sh | bash
# Optional env vars:
#   ARCH_ATLAS_REPO       Git clone URL (default: https://github.com/dadg-tech/arch-atlas.git)
#   ARCH_ATLAS_BRANCH     Git branch (default: main)
#   ARCH_ATLAS_DIR        Install directory (default: $HOME/arch-atlas)
#   ARCH_ATLAS_BIN_DIR    CLI symlink directory (default: $HOME/.local/bin)
#   ARCH_ATLAS_SKILLS_DIR Agent skills directory (default: $HOME/.agents/skills)
#   ARCH_ATLAS_START      Set to 1 (or pass --start) to start the local server after install
set -euo pipefail

REPO_URL="${ARCH_ATLAS_REPO:-https://github.com/dadg-tech/arch-atlas.git}"
BRANCH="${ARCH_ATLAS_BRANCH:-main}"
ATLAS_DIR="${ARCH_ATLAS_DIR:-$HOME/arch-atlas}"
BIN_DIR="${ARCH_ATLAS_BIN_DIR:-$HOME/.local/bin}"
SKILLS_DIR="${ARCH_ATLAS_SKILLS_DIR:-$HOME/.agents/skills}"
START_SERVER="${ARCH_ATLAS_START:-0}"

for arg in "$@"; do
  case "$arg" in
    --start) START_SERVER=1 ;;
    -h|--help)
      sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "arch-atlas install: unknown option: $arg" >&2
      exit 2
      ;;
  esac
done

need_cmd() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "arch-atlas install: required command not found: $1" >&2
    if [ "$1" = "bun" ]; then
      echo "Install Bun first: curl -fsSL https://bun.sh/install | bash" >&2
    fi
    exit 1
  fi
}

need_cmd git
need_cmd bun

echo "==> Installing DADG Arch Atlas"

if [ -d "$ATLAS_DIR/.git" ]; then
  if [ -z "$(git -C "$ATLAS_DIR" status --porcelain)" ]; then
    echo "--> Updating existing repo in $ATLAS_DIR"
    git -C "$ATLAS_DIR" pull --ff-only origin "$BRANCH"
  else
    echo "--> Existing repo in $ATLAS_DIR has local changes; skipping git pull"
  fi
elif [ -e "$ATLAS_DIR" ]; then
  echo "arch-atlas install: $ATLAS_DIR already exists and is not a git repo." >&2
  echo "Set ARCH_ATLAS_DIR=/other/path or remove it and retry." >&2
  exit 1
else
  echo "--> Cloning $REPO_URL into $ATLAS_DIR"
  mkdir -p "$(dirname "$ATLAS_DIR")"
  git clone --depth 1 --branch "$BRANCH" "$REPO_URL" "$ATLAS_DIR"
fi

mkdir -p "$ATLAS_DIR/projects"

echo "--> Installing dependencies (bun install)"
(cd "$ATLAS_DIR" && bun install --frozen-lockfile || bun install)

echo "--> Building static UI & data manifest (bun run build)"
(cd "$ATLAS_DIR" && bun run build)

echo "--> Linking CLI into $BIN_DIR/arch-atlas"
mkdir -p "$BIN_DIR"
chmod +x "$ATLAS_DIR/bin/arch-atlas"
ln -sfn "$ATLAS_DIR/bin/arch-atlas" "$BIN_DIR/arch-atlas"

echo "--> Installing agent skill into $SKILLS_DIR/atlas-explainer"
mkdir -p "$SKILLS_DIR"
SKILL_SRC="$ATLAS_DIR/skills/atlas-explainer"
SKILL_DST="$SKILLS_DIR/atlas-explainer"
if [ -L "$SKILL_DST" ] || [ ! -e "$SKILL_DST" ]; then
  ln -sfn "$SKILL_SRC" "$SKILL_DST"
elif [ -d "$SKILL_DST" ]; then
  cp "$SKILL_SRC/SKILL.md" "$SKILL_DST/SKILL.md"
else
  echo "arch-atlas install: $SKILL_DST exists and is not a directory/symlink; skipping skill install" >&2
fi

if [ "$START_SERVER" = "1" ]; then
  echo "--> Starting local server"
  ARCH_ATLAS_DIR="$ATLAS_DIR" "$BIN_DIR/arch-atlas" start
fi

cat <<EOF

Installed DADG Arch Atlas:
  Workspace:  $ATLAS_DIR
  CLI:        $BIN_DIR/arch-atlas -> $ATLAS_DIR/bin/arch-atlas
  Skill:      $SKILL_DST
  Cache/logs: ${ARCH_ATLAS_CACHE_DIR:-$HOME/.cache/arch-atlas} (created on start)

Next steps:
  arch-atlas start      # start local server on http://127.0.0.1:5199/
  arch-atlas status     # check server health & indexed projects
EOF

case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *)
    echo ""
    echo "Note: $BIN_DIR is not in your PATH. Add this to your shell profile:"
    echo "  export PATH=\"$BIN_DIR:\$PATH\""
    ;;
esac
