import { ChevronLeft, ChevronRight } from 'lucide-react'

export default function OpportunityPagination({ page = 1, limit = 20, total = 0, loading = false, onPageChange }) {
  const numericLimit = Number(limit)
  const numericTotal = Number(total)
  const safeLimit = Number.isSafeInteger(numericLimit) && numericLimit > 0 ? numericLimit : 20
  const safeTotal = Number.isFinite(numericTotal) && numericTotal > 0 ? Math.floor(numericTotal) : 0
  const pageCount = Math.ceil(safeTotal / safeLimit)
  if (pageCount <= 1) return null
  const numericPage = Number(page)
  const currentPage = Number.isSafeInteger(numericPage) ? Math.min(pageCount, Math.max(1, numericPage)) : 1

  return (
    <nav className="opportunity-pagination" aria-label="Opportunity result pages">
      <span aria-live="polite">Page {currentPage} of {pageCount}</span>
      <div>
        <button className="secondary-button" type="button" onClick={() => onPageChange?.(currentPage - 1)} disabled={loading || currentPage <= 1}>
          <ChevronLeft size={15} /> Previous
        </button>
        <button className="secondary-button" type="button" onClick={() => onPageChange?.(currentPage + 1)} disabled={loading || currentPage >= pageCount}>
          Next <ChevronRight size={15} />
        </button>
      </div>
      <small>The total includes source records. Low or unknown profile matches and strict failures are hidden; filters and sorting apply to this page.</small>
    </nav>
  )
}
