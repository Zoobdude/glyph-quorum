#set page(paper: "a4", margin: 2.5cm, numbering: "1")
#set text(size: 11pt)
#set par(justify: true)
#set heading(numbering: "1.1")

#align(center)[
  #text(size: 20pt, weight: "bold")[Article Title]

  Author Name \
  #datetime.today().display("[month repr:long] [day], [year]")
]

#v(1em)

*Abstract.* #lorem(50)

= Introduction
#lorem(80)

= Method
#lorem(60)

$ E = m c^2 $

= Conclusion
#lorem(40)
