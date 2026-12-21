// ─────────────────────────────────────────────────────────────────────
//  Dissertation
//  Title page, declaration, abstract, contents and lists, then chapters
//  that each start on a new page. Cite with @key or [@key]; the reference
//  list is built for you (pick the style in the editor's Refs tab).
// ─────────────────────────────────────────────────────────────────────
#let university = "University Name"
#let school     = "School of Computing and Engineering"
#let title      = "Dissertation Title"
#let subtitle   = "An optional subtitle that explains the title"
#let author     = "Your Name"
#let student-id = "S1234567"
#let degree     = "BSc (Hons) Computer Science"
#let supervisor = "Dr Supervisor Name"
#let submitted  = datetime.today()
#let word-count = "10,000"

#let accent = rgb("#5a1f2b")

#set document(title: title, author: author)
#set page(paper: "a4", margin: (inside: 3cm, outside: 2.5cm, y: 2.7cm))
#set text(size: 12pt, lang: "en", region: "gb")
#set par(justify: true, leading: 1em, spacing: 1.6em)
#set heading(numbering: "1.1")
#show heading: set block(above: 2em, below: 1em)
#show heading.where(level: 2): set text(size: 14pt)
#show heading.where(level: 3): set text(size: 12pt)
#set figure(gap: 0.9em)
#show figure.caption: set text(size: 10pt)
#show figure.where(kind: table): set figure.caption(position: top)
#set table(align: left, stroke: (x, y) => (top: if y <= 1 { 0.8pt } else { 0pt }, bottom: 0.8pt), inset: 7pt)
#show table.cell.where(y: 0): set text(weight: "bold")
#set math.equation(numbering: "(1)")
#set bibliography(title: "References")
#show link: set text(fill: accent)

// Chapters start on a new page with a large title; "Chapter 1" or
// "Appendix A" above it when numbered.
#let appendix = state("appendix", false)
#show heading.where(level: 1): it => {
  pagebreak(weak: true)
  set par(justify: false)
  v(2.5cm)
  if it.numbering != none {
    text(12pt, tracking: 0.1em, fill: accent, weight: "bold", upper(context {
      if appendix.get() [Appendix ] else [Chapter ]
      counter(heading).display(it.numbering)
    }))
    v(0.2em)
  }
  text(26pt, weight: "bold", it.body)
  v(1.5em)
}
#let placeholder(height: 5cm, label) = rect(
  width: 100%, height: height, radius: 3pt,
  fill: luma(247), stroke: (paint: luma(170), dash: "dashed"),
  align(center + horizon, text(9.5pt, fill: luma(120), label)),
)

// ── Title page ───────────────────────────────────────────────────────
#page(numbering: none)[
  #set align(center)
  #set par(justify: false)
  #set text(hyphenate: false)
  #text(13pt, tracking: 0.12em, weight: "bold", fill: accent, upper(university))
  #v(0.3em)
  #text(11pt, fill: luma(90), school)
  #v(1fr)
  #text(28pt, weight: "bold", title)
  #v(0.4em)
  #text(15pt, fill: luma(80), subtitle)
  #v(1fr)
  #text(14pt, author) \
  #text(11pt, fill: luma(90), student-id)
  #v(2.5em)
  #block(width: 75%)[
    A dissertation submitted in partial fulfilment of the requirements for
    the degree of *#degree*
  ]
  #v(1.5em)
  Supervised by #supervisor
  #v(1fr)
  #submitted.display("[month repr:long] [year]")
]

// ── Front matter (roman page numbers) ────────────────────────────────
#set page(numbering: "i", number-align: center)
#counter(page).update(1)

#heading(numbering: none, outlined: false)[Declaration]
I declare that this dissertation is my own work, that it has not been
submitted for any other degree or qualification, and that all sources are
acknowledged and referenced. I have followed the university's regulations on
academic integrity and the use of generative AI.

#v(3em)
#grid(
  columns: (auto, 6cm), column-gutter: 1em, row-gutter: 2.5em,
  [Signed], line(length: 100%, stroke: 0.5pt),
  [Date],   line(length: 100%, stroke: 0.5pt),
)
#v(2em)
Word count (excluding references and appendices): #word-count

#heading(numbering: none)[Abstract]
In 250–300 words: the problem and why it matters, your aims, the methods you
used, the key findings and what they mean. Write it last and make it stand
on its own.

#heading(numbering: none)[Acknowledgements]
Thank your supervisor, participants, family and anyone else who helped.

#show outline.entry.where(level: 1): set block(above: 1.2em)
#show outline.entry.where(level: 1): strong
#outline(title: "Contents", depth: 2)

#heading(numbering: none)[List of figures]
#outline(title: none, target: figure.where(kind: image))

#heading(numbering: none, outlined: false, level: 2)[List of tables]
#outline(title: none, target: figure.where(kind: table))

// ── Main matter (arabic page numbers) ────────────────────────────────
#set page(
  numbering: "1",
  header: context {
    set text(9pt, fill: luma(110))
    // No header on pages that open a chapter.
    let opens = query(heading.where(level: 1)).any(h => h.location().page() == here().page())
    if not opens [#title #h(1fr) #author]
  },
)
#counter(page).update(1)

= Introduction
== Background and motivation
Introduce the topic and the problem. Why does it matter, and to whom?

== Aims and objectives
State the aim, then the objectives or research questions that break it down.

== Structure of this dissertation
Outline what each chapter covers.

= Literature review
Critically review the existing work, organised by theme rather than by
author. Identify the gap your project addresses.

= Methodology
Explain and justify your research design, data collection, analysis and
ethical considerations.

#figure(
  placeholder(height: 6cm)[Research design diagram — drag an image in and replace this box],
  caption: [Overview of the research design.],
) <fig-design>

= Results
Present your findings without interpreting them yet, referring to figures
and tables such as @tab-participants.

#figure(
  table(
    columns: (1fr, auto, auto),
    table.header[Group][Participants][Response rate],
    [Undergraduate], [48], [62%],
    [Postgraduate],  [21], [55%],
    [Staff],         [12], [40%],
  ),
  caption: [Participants by group.],
) <tab-participants>

= Discussion
Interpret your findings and relate them back to the literature review.
What do they mean, and what are the limitations?

= Conclusion
Answer the research questions, state your contribution and suggest future
work.

// The reference list goes here. It is generated from the sources you cite.
// #bibliography

#appendix.update(true)
#set heading(numbering: "A.1", supplement: [Appendix])
#counter(heading).update(0)

= Ethics approval
Include your ethics approval letter and participant information sheet.

= Survey questions
Include instruments, interview schedules or extra data.
