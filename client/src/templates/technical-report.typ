// ─────────────────────────────────────────────────────────────────────
//  Technical / project report
//  For software, engineering and security projects: requirements,
//  design, implementation, testing and evaluation.
//  Cite with @key or [@key]; the reference list is built for you.
// ─────────────────────────────────────────────────────────────────────
#let university  = "University Name"
#let module-code = "AB1234"
#let module-name = "Individual Project"
#let title       = "Project Title"
#let subtitle    = "Technical report"
#let student     = "Your Name"
#let student-id  = "S1234567"
#let supervisor  = "Dr Supervisor Name"
#let submitted   = datetime.today()
#let word-count  = "5,000"

#let accent = rgb("#2b3f8f")

#set document(title: title, author: student)
#set text(size: 11pt, lang: "en", region: "gb")
#set par(justify: true, leading: 0.8em, spacing: 1.4em)
#set heading(numbering: "1.1")
#show heading: set block(above: 1.8em, below: 1em)
#show heading.where(level: 1): it => {
  pagebreak(weak: true)
  set text(size: 18pt, fill: accent)
  block(below: 1.2em, it)
}
#show heading.where(level: 2): set text(size: 13pt)
#set figure(gap: 0.9em)
#show figure.caption: set text(size: 9.5pt)
#show figure.where(kind: table): set figure.caption(position: top)
#set table(align: left, stroke: 0.5pt + luma(190), inset: 7pt, fill: (_, y) => if y == 0 { luma(240) })
#show table.cell.where(y: 0): set text(weight: "bold")
#show raw.where(block: true): set text(size: 9pt)
#show raw.where(block: true): set align(left)
#show raw.where(block: true): block.with(width: 100%, inset: 10pt, radius: 3pt, fill: luma(246), stroke: 0.5pt + luma(220))
#set math.equation(numbering: "(1)")
#set bibliography(title: "References")
#show link: set text(fill: accent)

#let placeholder(height: 5cm, label) = rect(
  width: 100%, height: height, radius: 3pt,
  fill: luma(247), stroke: (paint: luma(170), dash: "dashed"),
  align(center + horizon, text(9.5pt, fill: luma(120), label)),
)

// Coloured pass/fail markers for the test table.
#let pass = text(fill: rgb("#1e7a3c"), weight: "bold")[Pass]
#let fail = text(fill: rgb("#b42318"), weight: "bold")[Fail]

// ── Cover page ───────────────────────────────────────────────────────
#page(margin: 0pt)[
  #set par(justify: false)
  #set text(hyphenate: false)
  #grid(
    columns: (1.2cm, 1fr),
    rect(width: 100%, height: 100%, fill: accent),
    pad(x: 2.2cm, y: 2.6cm)[
      #text(10.5pt, tracking: 0.12em, weight: "bold", fill: accent, upper(university))
      #v(1fr)
      #text(12pt, fill: luma(90))[#module-code — #module-name]
      #v(0.3em)
      #text(32pt, weight: "bold", title)
      #v(0.2em)
      #text(16pt, fill: accent, subtitle)
      #v(1.3fr)
      #grid(
        columns: (auto, 1fr), column-gutter: 2em, row-gutter: 0.9em,
        text(fill: luma(100))[Author],     [#student (#student-id)],
        text(fill: luma(100))[Supervisor], supervisor,
        text(fill: luma(100))[Submitted],  submitted.display("[day] [month repr:long] [year]"),
        text(fill: luma(100))[Word count], word-count,
      )
    ],
  )
]

// ── Front matter (roman page numbers) ────────────────────────────────
#set page(
  paper: "a4",
  margin: (x: 2.5cm, top: 2.8cm, bottom: 2.5cm),
  header: context if counter(page).get().first() > 0 [
    #set text(9pt, fill: luma(110))
    #title #h(1fr) #student
    #v(-0.6em)
    #line(length: 100%, stroke: 0.4pt + luma(200))
  ],
  numbering: "i",
  number-align: center,
)
#counter(page).update(1)

#heading(numbering: none, outlined: false)[Executive summary]
Summarise the whole report on a single page for a reader who will read
nothing else: the problem, what you built or investigated, the key results
and your main recommendations.

#show outline.entry.where(level: 1): set block(above: 1.1em)
#show outline.entry.where(level: 1): strong
#outline(title: "Contents", depth: 2)

#heading(numbering: none, outlined: false, level: 2)[List of figures]
#outline(title: none, target: figure.where(kind: image))
#heading(numbering: none, outlined: false, level: 2)[List of tables]
#outline(title: none, target: figure.where(kind: table))

// ── Main matter (arabic page numbers) ────────────────────────────────
#set page(numbering: "1")
#counter(page).update(1)

= Introduction
== Background
Describe the organisation, problem or opportunity that motivated the
project, citing relevant sources.

== Aims and objectives
State the overall aim, then break it into objectives that are specific and
measurable — you will evaluate against these at the end.

+ *O1* — Review existing approaches to …
+ *O2* — Design and implement …
+ *O3* — Evaluate … against …

== Scope
Say what is in and out of scope, and any constraints (time, budget, access
to systems, legal or ethical).

= Requirements
#figure(
  table(
    columns: (auto, 1fr, auto),
    table.header[ID][Requirement][Priority],
    [FR1], [Users can sign in with their university account.], [Must],
    [FR2], [Administrators can export the audit log as CSV.], [Should],
    [NFR1], [Pages load in under one second on campus Wi-Fi.], [Should],
    [NFR2], [Passwords are stored with a memory-hard hash.], [Must],
  ),
  caption: [Functional (FR) and non-functional (NFR) requirements, prioritised with MoSCoW.],
) <tab-requirements>

= Design
Explain the architecture and the main design decisions, and justify them
against the requirements in @tab-requirements and the alternatives you
considered.

#figure(
  placeholder(height: 6cm)[Architecture diagram — drag an image in and replace this box],
  caption: [High-level architecture.],
) <fig-architecture>

= Implementation
Describe how the design in @fig-architecture was built: tools, languages,
libraries and anything that did not go to plan. Show only short, important
excerpts of code — put longer listings in an appendix.

#figure(
  ```python
  def hash_password(password: str) -> str:
      """Hash a password with Argon2id using the library defaults."""
      return PasswordHasher().hash(password)
  ```,
  caption: [Password hashing.],
)

= Testing
#figure(
  table(
    columns: (auto, 1fr, 1fr, auto),
    table.header[Test][Description][Expected result][Result],
    [T1], [Sign in with valid credentials], [Dashboard shown], pass,
    [T2], [Sign in with wrong password],    [Error, no session], pass,
    [T3], [Export audit log as CSV],        [File downloads],  fail,
  ),
  caption: [Test results against the requirements.],
)

= Evaluation
Evaluate the outcome against each objective from the introduction. Be
honest about limitations and what you would do differently.

= Conclusion and future work
Summarise what was achieved and recommend next steps.

// The reference list goes here. It is generated from the sources you cite.
// #bibliography

#set heading(numbering: "A.1", supplement: [Appendix])
#counter(heading).update(0)

= Project plan
Include your Gantt chart, risk register, or log of supervisor meetings.

= Code listings
Longer extracts of source code, configuration or test output.
