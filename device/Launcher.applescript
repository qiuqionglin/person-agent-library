on open location incoming
  set supportDir to POSIX path of (path to application support from user domain) & "Relay Local Browser/"
  try
    do shell script (quoted form of (supportDir & "node")) & " " & (quoted form of (supportDir & "app/open.mjs")) & " " & (quoted form of incoming)
  on error messageText
    display dialog messageText with title "Relay 本机浏览器" buttons {"好"} default button "好"
  end try
end open location
