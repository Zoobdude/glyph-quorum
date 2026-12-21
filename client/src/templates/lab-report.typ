// ─────────────────────────────────────────────────────────────────────
//  Lab report
//  Fill in the details below, then replace the guidance in each section.
//  Cite with @key or [@key]; the reference list is built for you.
//  Drag images into the editor to add your graphs and photos.
// ─────────────────────────────────────────────────────────────────────
#let title       = "Determining the Specific Heat Capacity of Aluminium"
#let module-code = "AB1234"
#let module-name = "Experimental Methods"
#let student     = "Your Name"
#let student-id  = "S1234567"
#let partners    = "Lab partner, Lab partner"
#let experiment-date = datetime.today()
#let demonstrator = "Demonstrator Name"

#let accent = rgb("#0f5b52")

#set document(title: title, author: student)
#set page(
  paper: "a4",
  margin: (x: 2.3cm, y: 2.4cm),
  header: context if counter(page).get().first() > 1 [
    #set text(9pt, fill: luma(110))
    #title #h(1fr) #student-id
  ],
  footer: context align(center, text(9pt, fill: luma(110), counter(page).display("1"))),
)
#set text(size: 11pt, lang: "en", region: "gb")
#set par(justify: true, leading: 0.75em, spacing: 1.3em)
#set heading(numbering: "1.1")
#show heading: set block(above: 1.6em, below: 0.9em)
#show heading.where(level: 1): set text(size: 13.5pt, fill: accent)
#set figure(gap: 0.9em)
#show figure.caption: set text(size: 9.5pt)
#show figure.where(kind: table): set figure.caption(position: top)
#set table(stroke: (x, y) => (top: if y <= 1 { 0.8pt } else { 0pt }, bottom: 0.8pt), inset: 6pt)
#show table.cell.where(y: 0): set text(weight: "bold")
#set math.equation(numbering: "(1)")
#set bibliography(title: "References")

// A dashed box to stand in for a graph or photo until you add one.
#let placeholder(height: 5cm, label) = rect(
  width: 100%, height: height, radius: 3pt,
  fill: luma(247), stroke: (paint: luma(170), dash: "dashed"),
  align(center + horizon, text(9.5pt, fill: luma(120), label)),
)

// ── Title block ──────────────────────────────────────────────────────
#block(width: 100%, inset: (bottom: 1em), stroke: (bottom: 1pt + accent))[
  #set par(justify: false)
  #set text(hyphenate: false)
  #text(10pt, fill: luma(90))[#module-code — #module-name · Lab report]
  #v(0.1em)
  #text(20pt, weight: "bold", title)
  #v(0.4em)
  #set text(10pt)
  #grid(
    columns: (auto, 1fr, auto, 1fr), column-gutter: 1em, row-gutter: 0.6em,
    text(fill: luma(100))[Author],     [#student (#student-id)],
    text(fill: luma(100))[Date],       experiment-date.display("[day] [month repr:long] [year]"),
    text(fill: luma(100))[Partners],   partners,
    text(fill: luma(100))[Demonstrator], demonstrator,
  )
]

#block(inset: (x: 1.2em), above: 1.5em, below: 1.8em)[
  #set text(10pt)
  #set par(spacing: 0.9em)
  *Abstract* \
  In one paragraph: what you set out to measure, how you measured it, the
  main result with its uncertainty, and how it compares with the accepted
  value. Write this last.
]

= Introduction
Explain the physical principle behind the experiment and why it is worth
measuring. Give the key equation you will use and define every symbol:

$ Q = m c Delta T $ <eq-heat>

where $Q$ is the heat supplied, $m$ the mass, $c$ the specific heat capacity
and $Delta T$ the change in temperature. Refer to equations by label, as in
@eq-heat.

== Aim and hypothesis
State precisely what you aim to determine and what you expect to find.

= Method
== Apparatus
- Aluminium block (1.00 kg) with heater and thermometer holes
- 12 V heater, power supply, ammeter and voltmeter
- Digital thermometer (resolution 0.1 °C) and stopwatch

== Procedure
+ Describe each step in the past tense and passive voice, in enough detail
  for someone else to repeat it.
+ Note the readings you took, how often, and how many repeats.
+ Mention the precautions you took to reduce errors.

#figure(
  placeholder(height: 4.5cm)[Diagram of the apparatus — drag an image in and replace this box],
  caption: [Experimental set-up.],
)

= Results
Present processed data in tables and graphs; put raw data in an appendix.
Every value needs units and an uncertainty.

#figure(
  table(
    columns: 4,
    align: (left, center, center, center),
    table.header[Run][$V$ (V)][$I$ (A)][$Delta T$ (°C)],
    [1], [11.9], [4.02], [12.4],
    [2], [12.0], [4.00], [12.6],
    [3], [11.9], [4.01], [12.3],
  ),
  caption: [Readings after 300 s of heating.],
) <tab-results>

#figure(
  placeholder[Graph of temperature against time — drag an image in and replace this box],
  caption: [Temperature of the block during heating. The gradient gives $Delta T slash t$.],
) <fig-graph>

From @tab-results and @fig-graph, the specific heat capacity was found to be
$c = (930 plus.minus 40) "J kg"^(-1) "K"^(-1)$.

= Discussion
Compare your result with the accepted value and say whether the difference
lies within your uncertainty. Identify the largest sources of systematic
and random error, and suggest specific improvements.

= Conclusion
Restate the main result, with its uncertainty, and whether the aim was met.

// The reference list goes here. It is generated from the sources you cite.
// #bibliography

#pagebreak(weak: true)
#set heading(numbering: "A.1", supplement: [Appendix])
#counter(heading).update(0)

= Raw data and calculations
Include raw readings and a worked example of each calculation, including
how uncertainties were propagated.
