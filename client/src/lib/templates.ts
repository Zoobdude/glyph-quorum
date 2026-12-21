// Each template is a plain .typ file in ../templates, so it can be compiled and
// edited as Typst. The thumbnails in public/templates are its first page,
// rendered by `npm run thumbnails --workspace client` (needs typst on PATH).
import coursework from '../templates/coursework.typ?raw'
import labReport from '../templates/lab-report.typ?raw'
import technicalReport from '../templates/technical-report.typ?raw'
import reflectiveReport from '../templates/reflective-report.typ?raw'
import dissertation from '../templates/dissertation.typ?raw'
import article from '../templates/article.typ?raw'
import report from '../templates/report.typ?raw'
import letter from '../templates/letter.typ?raw'
import notes from '../templates/notes.typ?raw'

export type TemplateGroup = 'University' | 'General'

export interface Template {
  id: string
  name: string
  /** Title given to a new document made from it. */
  title: string
  description: string
  group: TemplateGroup
  content: string
}

export const TEMPLATE_GROUPS: TemplateGroup[] = ['University', 'General']

export const TEMPLATES: Template[] = [
  {
    id: 'coursework', group: 'University', name: 'Coursework report', title: 'Coursework report',
    description: 'Cover page with module, student ID and word count, contents, sections, references and appendices.',
    content: coursework,
  },
  {
    id: 'lab-report', group: 'University', name: 'Lab report', title: 'Lab report',
    description: 'Abstract, introduction, method, results with tables and graphs, discussion and conclusion.',
    content: labReport,
  },
  {
    id: 'technical-report', group: 'University', name: 'Technical report', title: 'Technical report',
    description: 'For software, engineering and security projects: requirements, design, implementation, testing and evaluation.',
    content: technicalReport,
  },
  {
    id: 'reflective-report', group: 'University', name: 'Reflective report', title: 'Reflective report',
    description: "Gibbs' reflective cycle with an action plan and a table mapping skills or KSBs to evidence.",
    content: reflectiveReport,
  },
  {
    id: 'dissertation', group: 'University', name: 'Dissertation', title: 'Dissertation',
    description: 'Title page, declaration, abstract, contents and lists of figures and tables, chapters and appendices.',
    content: dissertation,
  },
  {
    id: 'article', group: 'General', name: 'Article', title: 'Untitled article',
    description: 'A short article with an abstract and numbered sections.',
    content: article,
  },
  {
    id: 'report', group: 'General', name: 'Report', title: 'Untitled report',
    description: 'A title page, contents, findings and recommendations.',
    content: report,
  },
  {
    id: 'letter', group: 'General', name: 'Letter', title: 'Untitled letter',
    description: 'A formal letter with addresses and a date.',
    content: letter,
  },
  {
    id: 'notes', group: 'General', name: 'Meeting notes', title: 'Meeting notes',
    description: 'Attendees, agenda, discussion and action items.',
    content: notes,
  },
]
