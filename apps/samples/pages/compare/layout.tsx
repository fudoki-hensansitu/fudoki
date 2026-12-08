import '../../compare/styles/app.css'
import { Footer } from '../../compare/components/compare-map'

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-svh flex-col">
      {children}
      <Footer />
    </div>
  )
}
