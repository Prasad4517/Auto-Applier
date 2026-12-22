import { ArrowUpRight, BriefcaseBusiness, FileText, Mail, Search, Sparkles } from 'lucide-react'
import { Link } from 'react-router-dom'

export default function AuthLayout({ children, compact = false }) {
  return (
    <main className={`auth-page${compact ? ' auth-page--compact' : ''}`}>
      <a className="skip-link" href="#auth-content">Skip to form</a>
      <aside className="auth-story" aria-label="Auto-Applier introduction">
        <Link className="brand brand--light" to="/" aria-label="Auto-Applier home">
          <span className="brand-mark"><BriefcaseBusiness size={19} strokeWidth={2.2} /></span>
          <span>auto<span className="brand-accent">applier</span></span>
        </Link>
        <div className="story-copy">
          <span className="eyebrow"><Sparkles size={14} /> YOUR NEXT CHAPTER STARTS HERE</span>
          <h1>A clearer next step in your job search.</h1>
          <p>Auto-Applier helps you review opportunities and prepare each application with the details in view.</p>
          <ol className="auth-flow-steps" aria-label="How Auto-Applier works">
            <li><span className="auth-flow-icon"><FileText size={17} /></span><span><strong>Upload your resume</strong><small>Review and confirm the profile details we find.</small></span><b>01</b></li>
            <li><span className="auth-flow-icon"><Search size={17} /></span><span><strong>Review matched opportunities</strong><small>Check job and drive details against your profile.</small></span><b>02</b></li>
            <li><span className="auth-flow-icon"><Mail size={17} /></span><span><strong>Connect your application email</strong><small>HR mail generation requires Gmail connection and automatic-send consent.</small></span><b>03</b></li>
          </ol>
        </div>
        <div className="story-footer"><span>Built for your next move.</span><ArrowUpRight size={16} /></div>
        <div className="story-orb story-orb--one" aria-hidden="true" />
        <div className="story-orb story-orb--two" aria-hidden="true" />
      </aside>
      <section id="auth-content" className="auth-main" tabIndex="-1">
        <div className="auth-mobile-brand">
          <Link className="brand" to="/" aria-label="Auto-Applier home">
            <span className="brand-mark"><BriefcaseBusiness size={19} strokeWidth={2.2} /></span>
            <span>auto<span className="brand-accent">applier</span></span>
          </Link>
        </div>
        <p className="auth-mobile-value">Upload your resume. Review matching roles. Prepare your next step.</p>
        <div className="auth-card">{children}</div>
        <p className="auth-legal">A more focused job search starts with one small step.</p>
      </section>
    </main>
  )
}
