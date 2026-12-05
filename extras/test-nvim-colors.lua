-- Tests for extras/nvim/colors/nightwire.lua. Loads it in a bare Neovim and
-- checks its colors against themes/nightwire.json, so the two can't drift.
-- Usage: nvim --headless -u NONE -l extras/test-nvim-colors.lua
local here = vim.fn.fnamemodify(debug.getinfo(1, 'S').source:sub(2), ':p:h')
-- Only this folder and Neovim's own runtime, so a copy in ~/.config/nvim can't stand in.
vim.o.runtimepath = here .. '/nvim,' .. vim.env.VIMRUNTIME
vim.o.termguicolors = true

local theme = vim.json.decode(table.concat(vim.fn.readfile(here .. '/../themes/nightwire.json'), '\n'))
local t = theme.colors

local failures = 0
local function check(name, got, want)
  if got ~= want then
    failures = failures + 1
    io.stderr:write(('FAIL %s: got %s, want %s\n'):format(name, vim.inspect(got), vim.inspect(want)))
  end
end

local function hex(n)
  return n and ('#%06x'):format(n) or nil
end

local function hl(group)
  return vim.api.nvim_get_hl(0, { name = group, link = false })
end

local function load(transparent)
  vim.g.nightwire_transparent = transparent
  vim.cmd 'hi clear'
  local ok, err = pcall(vim.cmd.colorscheme, 'nightwire')
  check('colorscheme loads', ok, true)
  if not ok then
    io.stderr:write(tostring(err) .. '\n')
    os.exit(1)
  end
end

-- Solid: Normal uses the theme's background.
load(false)
check('colors_name', vim.g.colors_name, 'nightwire')
check('background', vim.o.background, 'dark')
check('Normal.fg = foreground', hex(hl('Normal').fg), theme.foreground)
check('Normal.bg = background', hex(hl('Normal').bg), theme.background)

-- Default (transparent): Herdr's translucent panes show through.
load(nil)
check('Normal.bg transparent', hl('Normal').bg, nil)
check('Normal.fg transparent', hex(hl('Normal').fg), theme.foreground)

-- Theme roles.
check('Visual.bg = selection', hex(hl('Visual').bg), theme.selection)
check('Cursor.bg = cursor', hex(hl('Cursor').bg), theme.cursor)
check('CursorLineNr.fg = accent', hex(hl('CursorLineNr').fg), t.accent)
check('WinSeparator.fg = border', hex(hl('WinSeparator').fg), t.border)
check('StatusLine.bg = chrome', hex(hl('StatusLine').bg), t.chrome)
check('NormalFloat.bg = popover', hex(hl('NormalFloat').bg), t.popover)
check('PmenuSel.bg = selected', hex(hl('PmenuSel').bg), t.selected)
check('Comment.fg = dim', hex(hl('Comment').fg), t.dim)
check('Comment not italic', hl('Comment').italic, nil)
check('DiagnosticError.fg = blocked', hex(hl('DiagnosticError').fg), t.blocked)
check('DiagnosticOk.fg = done', hex(hl('DiagnosticOk').fg), t.done)
check('IncSearch.bg = working', hex(hl('IncSearch').bg), t.working)
check('MiniStatuslineModeNormal.bg = accent', hex(hl('MiniStatuslineModeNormal').bg), t.accent)
check('MiniStatuslineModeNormal.fg = accent_foreground', hex(hl('MiniStatuslineModeNormal').fg), t.accent_foreground)
check('MiniStatuslineModeInsert.bg = working', hex(hl('MiniStatuslineModeInsert').bg), t.working)

-- :terminal colors match the theme's 16 ANSI colors.
for i, want in ipairs(theme.ansi) do
  check('terminal_color_' .. (i - 1), vim.g['terminal_color_' .. (i - 1)], want)
end

if failures > 0 then
  io.stderr:write(failures .. ' check(s) failed\n')
  os.exit(1)
end
print 'nightwire nvim colors: all checks passed'
