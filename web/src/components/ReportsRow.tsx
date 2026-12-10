import React from 'react'
import { BarChart3, ChevronRight } from 'lucide-react'
import { launcherButton, launcherIcon, launcherRow } from './advancedToolsRow'

/** #734: Reports row in Advanced Tools. Opens the song report; has no switch because it only reads local records. */
export const ReportsRow: React.FC<{ rowClass: string; onOpenDialog?: () => void }> = ({ rowClass, onOpenDialog }) => (
  <div data-testid="reports-row" className="mb-2 last:mb-0">
    <div className={`${launcherRow(rowClass)} justify-between`}>
      <button type="button" data-testid="reports-expand" aria-haspopup="dialog" onClick={onOpenDialog} className={launcherButton}>
        <BarChart3 className={launcherIcon} aria-hidden="true" />
        <div className="flex flex-1 min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
          <span>Reports</span>
        </div>
        <span className="sr-only">Songs performed and how many times</span>
        <ChevronRight className="w-3.5 h-3.5 text-app-muted shrink-0" aria-hidden="true" />
      </button>
    </div>
  </div>
)
