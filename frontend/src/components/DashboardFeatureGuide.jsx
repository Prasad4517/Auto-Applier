import { BellRing, BriefcaseBusiness, FileText, Mail, Search, UserRound } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { GMAIL_SETTINGS_URL } from '../constants/mailbox-constants'

const WORKFLOW_FEATURES = [
  {
    number: '01',
    label: 'RESUME PARSING',
    title: 'Upload and review your resume',
    description: 'The parser extracts profile details in the background. Check the extracted information and correct it before confirming.',
    link: '/resume',
    linkLabel: 'Open resume parsing',
    icon: FileText,
    tone: 'resume',
  },
  {
    number: '02',
    label: 'CANDIDATE PROFILE',
    title: 'Keep your details current',
    description: 'Edit your skills, work history, education, projects, and job preferences whenever they change.',
    link: '/profile',
    linkLabel: 'Edit your profile',
    icon: UserRound,
    tone: 'profile',
  },
  {
    number: '03',
    label: 'JOB DISCOVERY',
    title: 'Collect roles from enabled sources',
    description: 'Discovery searches the configured sources and stores job details with source links for review.',
    link: '/jobs',
    linkLabel: 'Browse opportunities',
    icon: Search,
    tone: 'discovery',
  },
  {
    number: '04',
    label: 'MATCHING',
    title: 'Review matched jobs and walk-in drives',
    description: 'Compare source-checked roles and upcoming drives with your confirmed profile and preferences before deciding what to pursue.',
    link: '/jobs',
    linkLabel: 'Browse matched jobs',
    icon: BriefcaseBusiness,
    tone: 'matching',
  },
  {
    number: '05',
    label: 'UPDATES & APPLICATIONS',
    title: 'Follow activity in one place',
    description: 'Review new alerts in Notifications and keep a record of application activity in your workspace.',
    link: '/applications',
    linkLabel: 'Review applications',
    icon: BellRing,
    tone: 'activity',
  },
  {
    number: '06',
    label: 'OPTIONAL GMAIL ACCESS',
    title: 'Choose how Gmail is used',
    description: 'Connect Gmail when you are ready. Sending applications also requires a separate permission that you can manage in settings.',
    link: GMAIL_SETTINGS_URL,
    linkLabel: 'Manage Gmail access',
    icon: Mail,
    tone: 'gmail',
  },
]

export default function DashboardFeatureGuide() {
  const guideRef = useRef(null)

  useEffect(() => {
    const guide = guideRef.current
    if (!guide || !('IntersectionObserver' in window)) return undefined

    const cards = [...guide.querySelectorAll('.dashboard-feature-card')]
    guide.classList.add('has-scroll-reveal')
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return
        entry.target.classList.add('is-visible')
        observer.unobserve(entry.target)
      })
    }, { threshold: 0.14, rootMargin: '0px 0px -28px 0px' })

    cards.forEach((card) => observer.observe(card))
    return () => observer.disconnect()
  }, [])

  return (
    <section className="dashboard-feature-guide" aria-labelledby="dashboard-feature-guide-heading" ref={guideRef}>
      <div className="dashboard-feature-guide-heading">
        <div>
          <span className="eyebrow eyebrow--green">HOW YOUR WORKSPACE WORKS</span>
          <h2 id="dashboard-feature-guide-heading">A clear path from profile to opportunity</h2>
          <p>Scroll through the steps to see what each part of Auto-Applier does and where you can manage it.</p>
        </div>
        <span className="dashboard-feature-guide-count">06 <small>FEATURES</small></span>
      </div>
      <div className="dashboard-feature-grid">
        {WORKFLOW_FEATURES.map(({ number, label, title, description, link, linkLabel, icon: Icon, tone }) => (
          <article className={`dashboard-feature-card dashboard-feature-card--${tone}`} key={number}>
            <div className="dashboard-feature-card-top"><span className="dashboard-feature-number">{number}</span><span className="dashboard-feature-icon"><Icon size={18} aria-hidden="true" /></span></div>
            <span className="dashboard-feature-label">{label}</span>
            <h3>{title}</h3>
            <p>{description}</p>
            <Link to={link}>{linkLabel}<span aria-hidden="true">&#8594;</span></Link>
          </article>
        ))}
      </div>
    </section>
  )
}
