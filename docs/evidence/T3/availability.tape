Set Shell bash
Set Width 1280
Set Height 740
Set FontSize 21
Set TypingSpeed 35ms
Set WaitTimeout 15s
Hide
Type 'cd "$KEYLOOP_PROJECT_ROOT" && export PS1="$ " && clear'
Enter
Sleep 500ms
Show
Type "# Tuesday at Demo workshop: the inspection technician is booked 09:00-10:00."
Enter
Type "node scripts/demo-availability.mjs oil"
Enter
Wait+Screen /2026-12-01T09:00:00Z to 2026-12-01T10:00:00Z/
Sleep 3s
Type "node scripts/demo-availability.mjs inspection"
Enter
Wait+Screen /2026-12-01T10:00:00Z to 2026-12-01T10:30:00Z/
Sleep 3s
Type "node scripts/demo-availability.mjs saturday"
Enter
Wait+Screen /Closed day/
Sleep 3s
