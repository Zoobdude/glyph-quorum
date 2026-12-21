// ─────────────────────────────────────────────────────────────────────
//  Reflective report
//  Structured around Gibbs' reflective cycle (1988). Suits placements,
//  apprenticeship portfolios, group projects and professional practice.
//  Write in the first person. Cite with @key or [@key].
// ─────────────────────────────────────────────────────────────────────
#let university  = "University Name"
#let module-code = "AB1234"
#let module-name = "Professional Practice"
#let title       = "Reflecting on Leading a Team Project"
#let student     = "Your Name"
#let student-id  = "S1234567"
#let submitted   = datetime.today()
#let word-count  = "1,500"

#let accent = rgb("#7a3b69")

#set document(title: title, author: student)
#set page(
  paper: "a4",
  margin: (x: 2.5cm, y: 2.5cm),
  header: context if counter(page).get().first() > 1 [
    #set text(9pt, fill: luma(110))
    #module-code — Reflective report #h(1fr) #student-id
  ],
  footer: context align(center, text(9pt, fill: luma(110),
    counter(page).display("1 of 1", both: true))),
)
#set text(size: 12pt, lang: "en", region: "gb")
#set par(justify: true, leading: 0.85em, spacing: 1.5em)
#set heading(numbering: "1.")
#show heading: set block(above: 1.8em, below: 1em)
#show heading.where(level: 1): set text(size: 14pt, fill: accent)
#set figure(gap: 0.9em)
#show figure.caption: set text(size: 10pt)
#show figure.where(kind: table): set figure.caption(position: top)
#set table(align: left + top, stroke: 0.5pt + luma(190), inset: 7pt, fill: (_, y) => if y == 0 { accent.lighten(88%) })
#show table.cell.where(y: 0): set text(weight: "bold")
#set bibliography(title: "References")

// A shaded prompt box. Delete these once you have written each section.
#let prompt(body) = block(
  width: 100%, inset: (x: 10pt, y: 8pt), radius: 3pt,
  fill: accent.lighten(92%), stroke: (left: 2.5pt + accent),
  text(10pt, fill: luma(60), body),
)

// ── Title block ──────────────────────────────────────────────────────
#block(width: 100%, below: 2em)[
  #set par(justify: false)
  #set text(hyphenate: false)
  #text(10.5pt, tracking: 0.12em, weight: "bold", fill: accent, upper(university))
  #v(0.6em)
  #text(11pt, fill: luma(90))[#module-code — #module-name · Reflective report]
  #v(0.1em)
  #text(22pt, weight: "bold", title)
  #v(0.6em)
  #set text(10.5pt)
  #grid(
    columns: (auto, 1fr, auto, 1fr), column-gutter: 1em, row-gutter: 0.6em,
    text(fill: luma(100))[Student],    [#student (#student-id)],
    text(fill: luma(100))[Submitted],  submitted.display("[day] [month repr:long] [year]"),
    text(fill: luma(100))[Word count], word-count,
  )
  #v(0.4em)
  #line(length: 100%, stroke: 1pt + accent)
]

= Introduction
#prompt[Set the scene in a few sentences: where you were, what your role
was, and which experience you are reflecting on and why you chose it.]

= Description
#prompt[What happened? Describe the situation objectively — who was
involved, what you did, what others did and what the outcome was. Keep this
short; the marks are in the analysis.]

= Feelings
#prompt[What were you thinking and feeling before, during and after? How do
you think others felt? Be honest — this is where reflection starts.]

= Evaluation
#prompt[What was good and bad about the experience? A table can help you be
balanced.]

#figure(
  table(
    columns: (1fr, 1fr),
    table.header[What went well][What could have gone better],
    [Write a point here.], [Write a point here.],
    [Write a point here.], [Write a point here.],
  ),
  caption: [Evaluation of the experience.],
)

= Analysis
#prompt[Why did things happen the way they did? Make sense of the
experience using theory and evidence from the literature — models of team
working, leadership, communication or learning — and cite your sources.
This is the most important section.]

= Conclusion
#prompt[What did you learn? What else could you have done, and what would
have happened if you had?]

= Action plan
#prompt[What will you do differently next time? Make each goal specific,
measurable and time-bound.]

#figure(
  table(
    columns: (1.3fr, 1.6fr, 1fr, auto),
    table.header[Goal][Actions][Success measure][By],
    [Improve how I delegate tasks], [Agree roles in writing at the first team meeting; check in weekly.], [No missed handovers in the next project], [March],
    [Write a point here.], [Write a point here.], [Write a point here.], [—],
  ),
  caption: [Personal development action plan.],
)

#heading(numbering: none)[Skills and competencies evidenced]
#prompt[Optional — useful for apprenticeship portfolios (KSBs), placement
logs or module learning outcomes. Map each one to where it is evidenced.]

#table(
  columns: (auto, 1fr, auto),
  table.header[Ref.][Competency][Evidenced in],
  [K1], [Describe the knowledge, skill or behaviour.], [Section 5],
  [S1], [Describe the knowledge, skill or behaviour.], [Section 7],
)

// The reference list goes here. It is generated from the sources you cite.
// #bibliography
