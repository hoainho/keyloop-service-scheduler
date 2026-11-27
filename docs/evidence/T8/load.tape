Set Shell bash
Set Width 1260
Set Height 760
Set FontSize 19
Set TypingSpeed 25ms
Set WaitTimeout 100s
Hide
Type 'cd "$KEYLOOP_PROJECT_ROOT" && export PS1="$ " && clear'
Enter
Sleep 500ms
Show
Type "bash scripts/replay-quality.sh load"
Enter
Wait+Screen /Load replay completed/
Sleep 4s
