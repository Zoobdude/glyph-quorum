#set page(paper: "a4", margin: 2.5cm, numbering: "1")
#set text(size: 11pt)
#set heading(numbering: "1.")

#v(4cm)
#text(size: 28pt, weight: "bold")[Report Title]

#text(size: 14pt, fill: gray)[Subtitle or project name]

#v(1cm)
Prepared by Author Name \
#datetime.today().display("[month repr:long] [year]")

#pagebreak()
#outline()
#pagebreak()

= Summary
#lorem(60)

= Findings
== First finding
#lorem(50)

#table(
  columns: (1fr, auto, auto),
  table.header[*Item*][*Before*][*After*],
  [Throughput], [120], [185],
  [Error rate], [4.1%], [1.3%],
)

== Second finding
#lorem(50)

= Recommendations
+ First recommendation
+ Second recommendation
+ Third recommendation
