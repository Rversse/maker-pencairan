import './styles/skeleton.css'

type SkeletonRowsProps = {
  count?: number
  className?: string
}

export default function SkeletonRows({ count = 3, className = '' }: SkeletonRowsProps) {
  return (
    <div className={`mp-skeleton-list ${className}`} role="status" aria-label="Memuat data">
      {Array.from({ length: count }, (_, index) => (
        <div className="mp-skeleton-row" key={index} aria-hidden="true">
          <span className="mp-skeleton-bar mp-skeleton-bar--primary" />
          <span className="mp-skeleton-bar mp-skeleton-bar--secondary" />
        </div>
      ))}
    </div>
  )
}
