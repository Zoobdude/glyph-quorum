/**
 * Citation styles built into Typst's `bibliography(style: ...)`.
 * Kept in sync with server/src/citationStyles.ts, which validates what clients send.
 */
export type CitationStyle = string

export const DEFAULT_CITATION_STYLE = 'harvard-cite-them-right'

export const CITATION_STYLES: { id: string; label?: string; aliasOf?: string }[] = [
  { id: "alphanumeric", label: "Alphanumeric" },
  { id: "american-anthropological-association", label: "American Anthropological Association" },
  { id: "american-chemical-society", label: "ACS Guide 2022 revision" },
  { id: "american-geophysical-union", label: "American Geophysical Union" },
  { id: "american-institute-of-aeronautics-and-astronautics", label: "American Institute of Aeronautics and Astronautics" },
  { id: "american-institute-of-physics", label: "AIP Style Manual 4th edition" },
  { id: "american-medical-association", label: "AMA Manual of Style 11th edition" },
  { id: "american-meteorological-society", label: "American Meteorological Society" },
  { id: "american-physics-society", label: "American Physical Society" },
  { id: "american-physiological-society", label: "American Physiological Society" },
  { id: "american-political-science-association", label: "APSA Style Manual revised 2018 edition" },
  { id: "american-psychological-association", label: "APA Style 7th edition" },
  { id: "apa", aliasOf: "american-psychological-association" },
  { id: "american-society-for-microbiology", label: "American Society for Microbiology" },
  { id: "american-society-of-civil-engineers", label: "American Society of Civil Engineers" },
  { id: "american-society-of-mechanical-engineers", label: "American Society of Mechanical Engineers" },
  { id: "american-sociological-association", label: "ASA Style Guide 6th/7th edition" },
  { id: "angewandte-chemie", label: "Angewandte Chemie International Edition" },
  { id: "annual-reviews", label: "Annual Reviews (sorted by order of appearance)" },
  { id: "annual-reviews-author-date", label: "Annual Reviews (author-date)" },
  { id: "associacao-brasileira-de-normas-tecnicas", label: "Associação Brasileira de Normas Técnicas (Português - Brasil)" },
  { id: "association-for-computing-machinery", label: "Association for Computing Machinery" },
  { id: "biomed-central", label: "BioMed Central" },
  { id: "bristol-university-press", label: "Bristol University Press" },
  { id: "british-medical-journal", label: "BMJ" },
  { id: "bmj", aliasOf: "british-medical-journal" },
  { id: "cell", label: "Cell" },
  { id: "chicago-author-date", label: "Chicago Manual of Style 18th edition (author-date)" },
  { id: "chicago-notes", label: "Chicago Manual of Style 18th edition (notes and bibliography)" },
  { id: "chicago-fullnotes", aliasOf: "chicago-notes" },
  { id: "chicago-shortened-notes", label: "Chicago Manual of Style 18th edition (shortened notes and bibliography)" },
  { id: "copernicus", label: "Copernicus Publications" },
  { id: "cse-citation-sequence-brackets-8th-edition", label: "CSE Manual: Scientific Style and Format 8th edition (citation-sequence, brackets)" },
  { id: "council-of-science-editors", aliasOf: "cse-citation-sequence-brackets-8th-edition" },
  { id: "cse-name-year", label: "CSE Manual: Scientific Style and Format 9th edition (name-year)" },
  { id: "council-of-science-editors-author-date", aliasOf: "cse-name-year" },
  { id: "current-opinion", label: "Current Opinion journals" },
  { id: "deutsche-gesellschaft-für-psychologie", label: "Deutsche Gesellschaft für Psychologie 5. Auflage (Deutsch)" },
  { id: "deutsche-sprache", label: "Deutsche Sprache (Deutsch)" },
  { id: "elsevier-harvard", label: "Elsevier (author-date/Harvard, with titles)" },
  { id: "elsevier-vancouver", label: "Elsevier - NLM/Vancouver (citation-sequence)" },
  { id: "elsevier-with-titles", label: "Elsevier (numeric, with titles)" },
  { id: "frontiers", label: "Frontiers journals" },
  { id: "future-medicine", label: "Future Medicine journals" },
  { id: "future-science", label: "Future Science Group" },
  { id: "gb-7714-2005-numeric", label: "China National Standard GB/T 7714-2005 (numeric, 中文)" },
  { id: "gb-7714-2015-author-date", label: "China National Standard GB/T 7714-2015 (author-date, 中文)" },
  { id: "gb-7714-2015-note", label: "China National Standard GB/T 7714-2015 (note, 中文)" },
  { id: "gb-7714-2015-numeric", label: "China National Standard GB/T 7714-2015 (numeric, 中文)" },
  { id: "gost-r-705-2008-numeric", label: "Russian GOST R 7.0.5-2008 (numeric)" },
  { id: "harvard-cite-them-right", label: "Cite Them Right 12th edition (author-date/Harvard)" },
  { id: "institute-of-electrical-and-electronics-engineers", label: "IEEE Reference Guide version 11.29.2023" },
  { id: "ieee", aliasOf: "institute-of-electrical-and-electronics-engineers" },
  { id: "institute-of-physics-numeric", label: "Institute of Physics (numeric)" },
  { id: "iso-690-author-date", label: "ISO-690 (author-date, English)" },
  { id: "iso-690-numeric", label: "ISO-690 (numeric, English)" },
  { id: "karger", label: "Karger journals" },
  { id: "mary-ann-liebert-vancouver", label: "Mary Ann Liebert - NLM/Vancouver" },
  { id: "modern-humanities-research-association-notes", label: "MHRA Style Guide 4th edition (notes)" },
  { id: "modern-humanities-research-association", aliasOf: "modern-humanities-research-association-notes" },
  { id: "modern-language-association", label: "MLA Handbook 9th edition (in-text citations)" },
  { id: "mla", aliasOf: "modern-language-association" },
  { id: "modern-language-association-8", aliasOf: "modern-language-association" },
  { id: "mla-8", aliasOf: "modern-language-association" },
  { id: "multidisciplinary-digital-publishing-institute", label: "Multidisciplinary Digital Publishing Institute" },
  { id: "nature", label: "Nature" },
  { id: "nlm-citation-sequence", label: "NLM/Vancouver: Citing Medicine 2nd edition (citation-sequence)" },
  { id: "vancouver", aliasOf: "nlm-citation-sequence" },
  { id: "nlm-citation-sequence-superscript", label: "NLM/Vancouver: Citing Medicine 2nd edition (citation-sequence, superscript)" },
  { id: "vancouver-superscript", aliasOf: "nlm-citation-sequence-superscript" },
  { id: "pensoft", label: "Pensoft Journals" },
  { id: "public-library-of-science", label: "Public Library of Science" },
  { id: "plos", aliasOf: "public-library-of-science" },
  { id: "royal-society-of-chemistry", label: "Royal Society of Chemistry" },
  { id: "sage-vancouver", label: "SAGE - NLM/Vancouver" },
  { id: "sist02", label: "SIST02 (日本語)" },
  { id: "spie", label: "SPIE journals" },
  { id: "springer-basic", label: "Springer - Basic (numeric, brackets)" },
  { id: "springer-basic-author-date", label: "Springer - Basic (author-date)" },
  { id: "springer-fachzeitschriften-medizin-psychologie", label: "Springer - Fachzeitschriften Medizin Psychologie (Deutsch)" },
  { id: "springer-humanities-author-date", label: "Springer - Humanities (author-date)" },
  { id: "springer-lecture-notes-in-computer-science", label: "Springer - Lecture Notes in Computer Science" },
  { id: "springer-mathphys", label: "Springer - MathPhys (numeric, brackets)" },
  { id: "springer-socpsych-author-date", label: "Springer - SocPsych (author-date)" },
  { id: "springer-vancouver", label: "Springer - NLM/Vancouver (citation-sequence, brackets)" },
  { id: "taylor-and-francis-chicago-author-date", label: "Taylor & Francis Journals Standard Reference Style Guide: Chicago author-date version 2.0" },
  { id: "taylor-and-francis-national-library-of-medicine", label: "Taylor & Francis - NLM/Vancouver (citation-sequence, brackets)" },
  { id: "the-institution-of-engineering-and-technology", label: "The Institution of Engineering and Technology" },
  { id: "the-lancet", label: "The Lancet" },
  { id: "thieme", label: "Thieme-German (Deutsch)" },
  { id: "trends", label: "Trends journals" },
  { id: "turabian-author-date", label: "Chicago Manual of Style 17th edition (author-date)" },
  { id: "turabian-fullnote-8", label: "Chicago Manual of Style 17th edition (notes and bibliography, subsequent author-title)" },
]

const byId = new Map(CITATION_STYLES.map(s => [s.id, s]))

/** Human-readable name for a style id (aliases resolve to their target's name). */
export function styleLabel(id: string): string {
  const s = byId.get(id)
  if (!s) return id
  return s.label ?? styleLabel(s.aliasOf!)
}

/** Settings written before the full style list existed stored a two-way choice; map those onto real styles. */
export function normaliseStyle(value: unknown): CitationStyle {
  if (value === 'numbered') return 'ieee'
  if (value === 'author-date') return 'apa'
  return typeof value === 'string' && byId.has(value) ? value : DEFAULT_CITATION_STYLE
}
