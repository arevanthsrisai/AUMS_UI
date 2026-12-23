import { useEffect, useRef, useState } from 'react';
import { readMyAmritaProfile, type MyAmritaProfile } from '../lib/myAmrita';
import { Card } from './ui/Card';

const normalizeRoll = (value: string) => value.toUpperCase().replace(/[.\s-]/g, '');

export function MyAmritaProfileCard({ aumsRoll }: { aumsRoll?: string }) {
  const [profile, setProfile] = useState<MyAmritaProfile>();
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  const load = async () => {
    const abort = new AbortController();
    controller.current = abort;
    setProfile(undefined);
    setError('');
    setStatus('Reading your official MyAmrita profile…');
    try {
      setProfile(await readMyAmritaProfile(stage => {
        if (stage === 'consent') setStatus('Approve profile sharing in the connector tab.');
        else setStatus('Reading your official MyAmrita profile…');
      }, abort.signal));
    } catch (error) {
      if (!abort.signal.aborted) setError(error instanceof Error ? error.message : 'Could not read your MyAmrita profile.');
    } finally {
      if (!abort.signal.aborted) setStatus('');
    }
  };

  const photo = profile?.photo && /^data:image\/(jpeg|png|webp);base64,/.test(profile.photo) ? profile.photo : undefined;
  const sameStudent = !!profile && !!aumsRoll && normalizeRoll(aumsRoll) === normalizeRoll(profile.rollNumber);
  return <Card className="space-y-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="font-display text-lg font-bold text-ink">MyAmrita profile</h2>
        <p className="text-sm text-ink-faint">Read from the official Student Portal. Not saved on the server.</p>
      </div>
      <button type="button" className="btn-secondary" disabled={!!status} onClick={() => void load()}>{profile ? 'Refresh profile' : 'Load profile'}</button>
    </div>
    {status && <p role="status" className="text-sm text-ink-soft">{status}</p>}
    {error && <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{error}</p>}
    {profile && <>
      <div className="flex items-center gap-4">
        {photo && <img src={photo} alt="MyAmrita student" className="h-16 w-16 rounded-xl object-cover" />}
        <div><h3 className="font-semibold text-ink">{profile.name}</h3><p className="text-sm text-ink-soft">{profile.rollNumber}</p></div>
      </div>
      {aumsRoll && <p className="text-sm text-ink-soft">{sameStudent ? 'The AUMS and MyAmrita roll numbers match.' : 'The portal roll numbers do not match. The profiles are kept separate.'}</p>}
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        {Object.entries({ Programme: profile.programme, Specialization: profile.specialization, School: profile.school, Campus: profile.campus,
          Batch: profile.batch, Allotment: profile.allotment, 'Application number': profile.applicationNumber, Email: profile.email,
          'Mobile number': profile.phone }).filter(([, value]) => value).map(([label, value]) => <div key={label}>
          <dt className="text-ink-faint">{label}</dt><dd className="break-words text-ink">{value}</dd>
        </div>)}
      </dl>
    </>}
  </Card>;
}