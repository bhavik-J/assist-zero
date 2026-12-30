import { ListChecks, PenLine } from 'lucide-react'
import { Link } from 'react-router-dom'

const VERSIONS = [
  { to: '/written', Icon: PenLine, name: 'Written exam', text: 'Dictate full answers: essays, maths, code and English papers.' },
  { to: '/mcq', Icon: ListChecks, name: 'MCQ exam', text: 'Choose options by voice, for competitive exams.' },
]

export function HomePage() {
  return (
    <section aria-labelledby="home-title" className="space-y-5 rounded-lg border border-line bg-surface p-6">
      <h1 id="home-title" className="text-3xl font-bold leading-tight">Which exam are you taking?</h1>
      <ul className="grid gap-3 sm:grid-cols-2">
        {VERSIONS.map(({ to, Icon, name, text }) => (
          <li key={to}>
            <Link to={to} className="flex h-full items-start gap-4 rounded-md border border-line bg-bg p-5 transition-[border-color] hover:border-accent">
              <Icon aria-hidden className="size-8 shrink-0 text-accent" />
              <span>
                <span className="block text-xl font-semibold underline">{name}</span>
                <span className="mt-1 block text-muted">{text}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
