import { ExternalLink, ShieldAlert, ShieldCheck } from 'lucide-react'
import { formatCheckedAt, safeHttpUrl, sourceLabel } from '../utils/opportunity-display'

export default function OpportunitySourceFooter({ sourceUrl, sourceName, verified, lastVerifiedAt, evidence, label = 'Application details checked' }) {
  const safeSourceUrl = safeHttpUrl(sourceUrl)
  return (
    <footer className={`source-verification ${verified ? 'source-verification--verified' : 'source-verification--unverified'}`}>
      <div className="source-verification-heading">
        <span className="source-verification-icon">{verified ? <ShieldCheck size={16} /> : <ShieldAlert size={16} />}</span>
        <span><strong>{verified ? 'Verified from source' : 'Needs source verification'}</strong><small>{label}</small></span>
      </div>
      <div className="source-verification-meta">
        <span><small>Source</small><strong>{sourceLabel(sourceUrl, sourceName)}</strong></span>
        <span><small>Last checked</small><strong>{formatCheckedAt(lastVerifiedAt)}</strong></span>
        {safeSourceUrl && <a href={safeSourceUrl} target="_blank" rel="noopener noreferrer">Open original <ExternalLink size={13} /></a>}
      </div>
      {evidence && <blockquote>{evidence}</blockquote>}
    </footer>
  )
}
