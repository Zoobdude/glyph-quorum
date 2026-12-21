// ─────────────────────────────────────────────────────────────────────
//  Coursework report
//  1. Fill in your details below — they appear on the cover and headers.
//  2. Write your report. Cite with @key or [@key]; the reference list is
//     built for you (pick the style in the editor's Refs tab).
// ─────────────────────────────────────────────────────────────────────
#let university  = "University Name"
#let module-code = "AB1234"
#let module-name = "Module Title"
#let title       = "Assignment Title"
#let subtitle    = "Coursework report"
#let student     = "Your Name"
#let student-id  = "S1234567"
#let tutor       = "Dr Tutor Name"
#let submitted   = datetime.today()
#let word-count  = "2,500"

#let accent = rgb("#1f3a5f")

#set document(title: title, author: student)
#set text(size: 12pt, lang: "en", region: "gb")
#set par(justify: true, leading: 0.85em, spacing: 1.5em)
#set heading(numbering: "1.1")
#show heading: set block(above: 1.8em, below: 1em)
#show heading.where(level: 1): set text(size: 15pt, fill: accent)
#show heading.where(level: 2): set text(size: 12.5pt)
#set figure(gap: 0.9em)
#show figure.caption: set text(size: 10pt)
#show figure.where(kind: table): set figure.caption(position: top)
#set table(align: left, stroke: 0.5pt + luma(190), inset: 7pt)
#show table.cell.where(y: 0): set text(weight: "bold")
#set math.equation(numbering: "(1)")
#set bibliography(title: "References")
#show link: set text(fill: accent)

// ── Cover page ───────────────────────────────────────────────────────
#page(margin: 2.5cm)[
  #set par(justify: false)
  #set text(hyphenate: false)
  #text(10.5pt, tracking: 0.12em, weight: "bold", fill: accent, upper(university))
  #v(-0.4em)
  #line(length: 100%, stroke: 1.5pt + accent)

  #v(1fr)
  #text(12pt, fill: luma(90))[#module-code — #module-name]
  #v(0.2em)
  #text(30pt, weight: "bold", title)
  #v(0.2em)
  #text(15pt, fill: luma(90), subtitle)
  #v(1.2fr)

  #grid(
    columns: (auto, 1fr), column-gutter: 2em, row-gutter: 0.9em,
    text(fill: luma(100))[Student],    student,
    text(fill: luma(100))[Student ID], student-id,
    text(fill: luma(100))[Tutor],      tutor,
    text(fill: luma(100))[Submitted],  submitted.display("[day] [month repr:long] [year]"),
    text(fill: luma(100))[Word count], word-count,
  )
  #v(1.5em)
  #line(length: 100%, stroke: 0.5pt + luma(190))
  #text(9.5pt, fill: luma(90))[
    I confirm that this work is my own. Where I have used the work of others, it
    is acknowledged and referenced, and I have followed the university's rules
    on academic integrity and the use of AI tools.
  ]
]

// ── Running header and footer for the rest of the report ─────────────
#set page(
  paper: "a4",
  margin: (x: 2.5cm, top: 2.8cm, bottom: 2.5cm),
  header: [
    #set text(9pt, fill: luma(110))
    #module-code — #title #h(1fr) #student-id
    #v(-0.6em)
    #line(length: 100%, stroke: 0.4pt + luma(200))
  ],
  footer: context align(center, text(9pt, fill: luma(110),
    counter(page).display("1 of 1", both: true))),
)
#counter(page).update(1)

#show outline.entry.where(level: 1): set block(above: 1.1em)
#show outline.entry.where(level: 1): strong
#outline(title: "Contents", depth: 2)
#pagebreak()

= Introduction
Set out the context of the assignment and the question or brief you are
answering. Say why it matters, and finish with a short paragraph explaining
how the rest of the report is organised.

= Background
Summarise what is already known, drawing on the sources you have read.
Compare and contrast authors rather than describing them one at a time, and
cite as you go — for example `@smith2021` or `[@smith2021; @jones2019]`.

== Key concepts
Define the terms and models the rest of the report relies on.

= Analysis
Present your main argument or findings. Use figures and tables where they
make a point clearer, and refer to them in the text (see @tab-example).

#figure(
  table(
    columns: (1fr, auto, auto),
    align: (left, right, right),
    table.header[Option][Cost (£)][Score],
    [Option A], [1,200], [7.5],
    [Option B], [950],   [6.8],
    [Option C], [1,480], [8.1],
  ),
  caption: [A short, descriptive caption.],
) <tab-example>

= Discussion
Interpret what you found. What does it mean, what are its limitations, and
how does it relate to the sources in the background section?

= Conclusion
Answer the question you set out in the introduction. Do not introduce new
material here; make recommendations if the brief asks for them.

// The reference list goes here. It is generated from the sources you cite.
// #bibliography

// ── Appendices ───────────────────────────────────────────────────────
#pagebreak(weak: true)
#set heading(numbering: "A.1", supplement: [Appendix])
#counter(heading).update(0)

= Supporting material
Put material that supports the report but would interrupt it — raw data,
questionnaires, extra screenshots — in appendices.
