import { useState } from 'react';
import { Card } from '../components/ui/Card';
import { ProgressRing } from '../components/ui/ProgressRing';
import { Badge } from '../components/ui/Badge';
import { OFFICIAL_ATTENDANCE, type MyAmritaReport } from '../lib/myAmrita';

export function MyAmritaAttendancePage({ report, synchronized = false }: { report: MyAmritaReport; synchronized?: boolean }) {
  const [error, setError] = useState('');
  const term = report.terms.find(item => item.id === report.selectedTermId);
  return <div className="space-y-6">
    <Card className="space-y-3">
      <h2 className="font-display text-xl font-bold text-ink">MyAmrita attendance</h2>
      <p className="text-sm font-medium text-ink">{term?.name} · {synchronized ? 'Synced manually, not live' : 'Saved report, not live'}</p>
      <p className="text-sm text-ink-faint">{report.updatedAt ? `${synchronized ? 'Last successful sync' : 'Recorded'}: ${new Date(report.updatedAt).toLocaleString()}` : 'The source file does not provide a verified capture time.'} This copy does not refresh automatically.</p>
      <div className="flex flex-wrap gap-2">
        <a className="btn-secondary min-h-[44px]" href={OFFICIAL_ATTENDANCE} target="_blank" rel="noopener noreferrer">Open live report on MyAmrita</a>
        <button type="button" className="btn-secondary min-h-[44px]" onClick={async () => {
          setError('');
          try { (await import('../lib/myAmritaSnapshot')).downloadAttendanceSnapshot(report); }
          catch { setError('Could not save the attendance snapshot.'); }
        }}>Save attendance snapshot</button>
      </div>
      {error && <p className="text-sm text-rose-600 dark:text-rose-400" role="alert">{error}</p>}
    </Card>
    {report.subjects.length === 0 && <Card>No attendance records for this term.</Card>}
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {report.subjects.map(subject => <Card key={subject.courseId} className="space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="font-mono text-sm font-semibold text-brand-500">{subject.courseCode}</p>
            <h3 className="font-semibold text-ink">{subject.name}</h3>
            <p className="break-words text-xs text-ink-faint">{subject.className}</p>
          </div>
          {subject.totalClasses !== 0 && subject.attendance !== null && <ProgressRing value={subject.attendance} size={56} stroke={5} label={subject.courseCode} />}
        </div>
        {subject.faculty.length > 0 && <p className="text-sm text-ink-soft">{subject.faculty.join(' · ')}</p>}
        {subject.totalClasses === 0 ? <p className="text-sm text-ink-soft">No classes conducted yet.</p> : <div className="flex flex-wrap gap-2">
          {subject.attendance === null && <Badge tone="neutral">Percentage unavailable</Badge>}
          {([['Total', subject.totalClasses], ['Present', subject.attendedClasses], ['Absent', subject.absent], ['Duty leave', subject.dutyLeave], ['Medical leave', subject.medicalLeave]] as const).map(([label, value]) =>
            <Badge key={label} tone="neutral">{label}: {value ?? '—'}</Badge>)}
        </div>}
      </Card>)}
    </div>
  </div>;
}