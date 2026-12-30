// Publish to Xiaomi Themes, one step at a time. Details come from the theme, the proof of
// copyright is put together automatically, and Submit does every upload in one go.
import { useEffect, useMemo, useRef, useState } from 'react';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { openUrl } from '@tauri-apps/plugin-opener';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CircleCheck,
  CircleUserRound,
  CircleX,
  ExternalLink,
  ChevronRight,
  FileArchive,
  FileDiff,
  Film,
  FolderPlus,
  Loader2,
  LogIn,
  PartyPopper,
  Plus,
  Save,
  Send,
  X,
} from 'lucide-react';
import { formatBytes, plural } from '../../lib/format';
import * as A from '../../state/actions';
import { runCommand } from '../../state/commands';
import { useStore } from '../../state/store';
import {
  PUBLISH_STEPS,
  TASKS,
  exportProof,
  cancelPublishing,
  pageProblems,
  publishSeparately,
  makeFor,
  existingEntry,
  loadOutline,
  proofKey,
  loadTags,
  pausePublishing,
  refreshProofInfo,
  runPublish,
  setStep,
  signIn,
  signOut,
  addProofPaths,
  removeProofRoot,
  setProofIncluded,
  artworkIncluded,
  startOver,
  suggestChangeLog,
  ticked,
  updateForm,
  uploadVideo,
  usePublish,
  usePublished,
  canUpdate,
  startPublishing,
  type PublishStep,
} from '../../state/publish';
import { useRecord } from '../../state/publishNotes';
import { runFix, useReadiness } from '../../state/readiness';
import { ProofTree, proofTag } from './ProofTree';
import { ProofChecks, ReadinessStrip, ReviewNotes } from './PublishReadiness';
import { api, errorMessage, type DesignerProductRow } from '../../lib/api';
import { explainRefusal } from '../../lib/stationRefusal';
import { THEME_TARGETS } from '../../lib/themeTarget';
import { confirmDialog, toast } from '../../state/store';

const STATION = 'https://zhuti.designer.intl.xiaomi.com/';

export function PublishWizard() {
  const step = usePublish((s) => s.step);
  const running = usePublish((s) => s.running);
  const signedIn = useStore((s) => !!s.designer?.signedIn);
  const order: PublishStep[] = ['account', 'details', 'proof', 'submit', 'done'];
  const at = order.indexOf(step);
  const updateOf = usePublish((s) => s.updateOf);
  const detailsDone = usePublish((s) => !pageProblems(s).length);
  const opening = usePublish((s) => s.opening);

  return (
    <div className="view">
      <div className="view-pad publish-view">
        <div className="view-header">
          <div>
            <h1>{updateOf ? (updateOf.live ? `New version of ${updateOf.productName}` : `Resubmit ${updateOf.productName}`) : 'Publish to Xiaomi Themes'}</h1>
            <div className="sub">
              {updateOf && !updateOf.live
                ? `Uploads the open project in place of the rejected ${updateOf.productName} and sends it for review again.`
                : updateOf
                ? `Uploads the open project as an update to ${updateOf.productName}${updateOf.versionName ? ` (now ${updateOf.versionName})` : ''} and sends it for review.`
                : 'Sends this theme to the Xiaomi Theme Design Station for review, the same way the website does.'}{' '}
              What you fill in here is kept with the theme on this computer.
            </div>
          </div>
          <div className="actions">
            <button className="btn" onClick={pausePublishing} disabled={running}>
              <ArrowLeft /> Check & export
            </button>
            {step !== 'done' && (
              <button
                className="btn"
                disabled={running || opening}
                onClick={async () => {
                  const ok = await confirmDialog({
                    title: 'Start over?',
                    message: 'Store details, tags and the files and notes for the proof of copyright are cleared and filled in from the theme again. Your files and past reviews stay.',
                    confirmLabel: 'Start over',
                  });
                  if (ok) startOver();
                }}
              >
                Start over…
              </button>
            )}
          </div>
        </div>

        {step !== 'done' && (
          <ol className="stepper" aria-label="Publishing steps">
            {PUBLISH_STEPS.map((s, i) => {
              const done = s.id === 'account' ? signedIn : i < at && (s.id !== 'details' || detailsDone);
              const current = s.id === step;
              // Only sending needs the account.
              const reachable = signedIn || s.id !== 'submit';
              return (
                <li key={s.id} className={`${current ? 'is-current' : ''} ${done ? 'is-done' : ''}`}>
                  <button disabled={running || opening || current || !reachable} onClick={() => setStep(s.id)} aria-current={current ? 'step' : undefined}>
                    <span className="stepper-dot">{done && !current ? <Check /> : i + 1}</span>
                    {s.label}
                  </button>
                </li>
              );
            })}
          </ol>
        )}

        {opening ? (
          <div className="surface surface-pad publish-card">
            <div className="row muted" role="status">
              <Loader2 className="spin" /> Filling in what is known about this theme…
            </div>
          </div>
        ) : (
          <>
            {step !== 'done' && step !== 'submit' && <ReadinessStrip />}
            <div className="surface surface-pad publish-card">
              {step === 'account' && <AccountStep />}
              {step === 'details' && <DetailsStep />}
              {step === 'proof' && <ProofStep />}
              {step === 'submit' && <SubmitStep />}
              {step === 'done' && <DoneStep />}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function StepNav({ back, next, nextLabel, nextDisabled, hint }: { back?: PublishStep; next?: () => void; nextLabel?: string; nextDisabled?: boolean; hint?: string }) {
  return (
    <div className="publish-nav">
      {back && (
        <button className="btn" onClick={() => setStep(back)}>
          <ArrowLeft /> Back
        </button>
      )}
      <span className="grow muted">{hint}</span>
      {next && (
        <button className="btn btn-primary" onClick={next} disabled={nextDisabled}>
          {nextLabel ?? 'Next'} <ArrowRight />
        </button>
      )}
    </div>
  );
}

function AccountStep() {
  const designer = useStore((s) => s.designer);
  const signingIn = usePublish((s) => s.signingIn);
  if (designer?.signedIn) {
    return (
      <>
        <h2>Account</h2>
        <div className="row publish-account">
          {designer.profilePic ? <img src={designer.profilePic} alt="" className="publish-avatar" /> : <CircleUserRound />}
          <div className="grow">
            <b>{designer.nickname ?? 'Designer'}</b>
            <div className="muted">{designer.registrationStatus === 'VERIFIED' ? 'Verified designer' : designer.registrationStatus?.toLowerCase() ?? ''}</div>
          </div>
          <button className="btn btn-sm" onClick={() => void signOut()}>Use another account</button>
        </div>
        <StepNav next={() => setStep('details')} />
      </>
    );
  }
  return (
    <div className="publish-signin">
      <CircleUserRound className="publish-signin-icon" />
      <h2>Sign in to the Theme Design Station</h2>
      <p className="muted">
        Use the Mi account your designer profile is registered with. Xiaomi’s own sign-in page opens in a new window: enter your password, then the code Xiaomi e-mails or texts you. The window closes by itself when you’re in, and you stay signed in next time.
      </p>
      <button className="btn btn-primary" onClick={() => void signIn()}>
        {signingIn ? <Loader2 className="spin" /> : <LogIn />} {signingIn ? 'Waiting for you to sign in…' : 'Sign in with Mi account'}
      </button>
      <button className="btn" onClick={() => setStep('details')}>
        Prepare everything first <ArrowRight />
      </button>
      {designer?.message && <div className="field-error">{designer.message}</div>}
      <div className="field-hint">
        Not a designer yet?{' '}
        <button className="btn-link" onClick={() => void openUrl(STATION)}>Register on the Design Station</button>
      </div>
    </div>
  );
}

/** The theme's entry in the store that this publish is not about, though it could be. */
function useStoreEntry(): DesignerProductRow | undefined {
  const updateOf = usePublish((s) => s.updateOf);
  const separate = usePublish((s) => s.separate);
  const name = usePublish((s) => s.form.productName);
  const rows = usePublished((s) => s.rows);
  const record = useRecord();
  return updateOf ? undefined : existingEntry(rows, separate ? null : record?.productId, name);
}

/** New version or a theme of its own: decided by the app, changed here. */
function WhichTheme() {
  const updateOf = usePublish((s) => s.updateOf);
  const separate = usePublish((s) => s.separate);
  const running = usePublish((s) => s.running);
  const entry = useStoreEntry();
  const other = (
    <button className="btn btn-sm" disabled={running} onClick={() => void publishSeparately()}>
      It’s a different theme
    </button>
  );
  if (updateOf)
    return (
      <div className="publish-callout is-info">
        <CircleCheck className="ok" />
        <div className="grow">
          {updateOf.live ? (
            <>This goes up as a new version of <b>{updateOf.productName}</b>, which you already have in the store.</>
          ) : (
            <>This replaces <b>{updateOf.productName}</b>, which was turned down before.</>
          )}
        </div>
        {other}
      </div>
    );
  if (!entry) return null;
  const updatable = canUpdate(entry);
  return (
    <div className="publish-callout is-warn">
      <AlertTriangle />
      <div className="grow">
        {separate || updatable
          ? `You already have “${entry.productName}”. A second theme with the same name is usually rejected${separate ? ', so give this one another name' : ''}.`
          : `“${entry.productName}” is still being reviewed. Xiaomi takes a new version once that is finished.`}
      </div>
      {updatable ? (
        <button
          className="btn btn-sm"
          onClick={async () => {
            try {
              startPublishing(await api.designerProduct(entry.productId));
            } catch (e) {
              toast('error', errorMessage(e));
            }
          }}
        >
          Make it a new version
        </button>
      ) : (
        !separate && other
      )}
    </div>
  );
}

/** All a new version of a theme needs from its designer. */
function WhatsNew() {
  const form = usePublish((s) => s.form);
  const updateOf = usePublish((s) => s.updateOf);
  const running = usePublish((s) => s.running);
  const record = useRecord();
  if (!updateOf?.live) return null;
  return (
    <>
      <div className="field">
        <label htmlFor="publish-whats-new">What’s new in this version?</label>
        <textarea
          id="publish-whats-new"
          className="textarea"
          rows={3}
          value={form.changeLog}
          onChange={(e) => updateForm({ changeLog: e.target.value })}
          maxLength={1000}
          disabled={running}
          placeholder="New icons for…, fixed the clock on…"
        />
        <div className="row publish-suggest">
          {record?.sent && (
            <button className="btn btn-sm" disabled={running} onClick={() => void suggestChangeLog('sent')} title="Lists the parts that differ from the version last sent from this app">
              <FileDiff /> List what changed
            </button>
          )}
          <button className="btn btn-sm" disabled={running} onClick={() => void suggestChangeLog('file')} title="Lists the parts that differ from an earlier version you have as a file">
            <FileDiff /> Compare with an older .mtz…
          </button>
          <span className="field-hint grow">People see this in the store. Say what they will notice.</span>
        </div>
      </div>
      <div className="field">
        <label htmlFor="publish-version">Version</label>
        <input id="publish-version" className="input publish-version" value={form.versionName} disabled={running} onChange={(e) => updateForm({ versionName: e.target.value })} />
        {updateOf.versionName && <span className="field-hint">In the store now: {updateOf.versionName}</span>}
      </div>
    </>
  );
}

function DetailsStep() {
  const form = usePublish((s) => s.form);
  const tags = usePublish((s) => s.tags);
  const tagGroups = usePublish((s) => s.tagGroups);
  const miuiVersion = usePublish((s) => s.miuiVersion);
  const gifUrl = usePublish((s) => s.gifUrl);
  const uploadingVideo = usePublish((s) => s.uploadingVideo);
  const progress = usePublish((s) => s.progress);
  const [tagInput, setTagInput] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  useEffect(() => void loadTags(), []);

  const setTags = (next: string[]) => usePublish.setState({ tags: next });
  const addTag = (raw: string) => {
    const tag = raw.trim();
    if (!tag || tags.includes(tag) || /[,;]/.test(tag) || tags.length >= 10) return;
    setTags([...tags, tag]);
  };
  const updateOf = usePublish((s) => s.updateOf);
  const signedIn = useStore((s) => !!s.designer?.signedIn);
  const problems = pageProblems({ form, tags });
  const field = (key: keyof typeof form) => ({ value: form[key], onChange: (e: { target: { value: string } }) => updateForm({ [key]: e.target.value }) });

  return (
    <>
      <h2>Store details</h2>
      <p className="muted publish-lead">
        {updateOf?.live
          ? `Taken from ${updateOf.productName} in the store. You say what is new on the last step.`
          : updateOf
          ? `Taken from ${updateOf.productName} on the station. It has not been live yet, so the version can stay as it is and no change log is needed.`
          : 'Filled in from the theme’s details. This is what people see in the Themes app.'}
      </p>
      <WhichTheme />
      <ReviewNotes addable={false} />
      <div className="publish-grid">
        <div className="field">
          <label>Theme name</label>
          <input className="input" {...field('productName')} maxLength={18} />
          <span className="field-hint">{form.productName.length}/18</span>
        </div>
        <div className="field">
          <label>Version</label>
          <input className="input" {...field('versionName')} />
          {updateOf?.versionName && <span className="field-hint">{updateOf.live ? 'On the store' : 'Rejected'}: {updateOf.versionName}</span>}
        </div>
        <div className="field">
          <label>Designer</label>
          <input className="input" {...field('designerName')} maxLength={20} />
        </div>
        <div className="field">
          <label>Author</label>
          <input className="input" {...field('authorName')} maxLength={20} />
        </div>
        <div className="field">
          <label>Works on</label>
          <select
            className="select"
            value={miuiVersion}
            title="The theme is changed along with it: the station refuses one made for another system"
            onChange={(e) => {
              const station = e.target.value as 'V12' | 'V15' | 'V17';
              usePublish.setState({ miuiVersion: station });
              const target = THEME_TARGETS.find((t) => t.station === station);
              if (target) void makeFor(target);
            }}
          >
            {updateOf && <option value="V12">MIUI 12</option>}
            <option value="V15">Xiaomi HyperOS</option>
            <option value="V17">Xiaomi HyperOS 3</option>
          </select>
        </div>
      </div>
      <div className="field">
        <label>Description</label>
        <textarea className="textarea" rows={3} {...field('description')} maxLength={1000} />
        <span className="field-hint">
          {form.description.length}/1000 · The station takes one description, in English. Names and descriptions for other languages belong to the theme:{' '}
          <button className="btn-link" onClick={() => A.goTo('design', 'info')}>Theme details</button>
        </span>
      </div>
      <div className="field">
        <label>Tags <span className="muted">· up to 6 recommended{tagGroups.length && tags.length ? ', suggested from your theme’s keywords' : ''}</span></label>
        {tags.length > 0 && (
          <div className="chips">
            {tags.map((t) => (
              <span key={t} className="chip" aria-pressed="true">
                {t}
                <button className="chip-x" aria-label={`Remove ${t}`} onClick={() => setTags(tags.filter((x) => x !== t))}><X /></button>
              </span>
            ))}
          </div>
        )}
        <div className="row">
          <input
            className="input grow"
            value={tagInput}
            placeholder="Type a tag and press Enter"
            onChange={(e) => setTagInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                addTag(tagInput);
                setTagInput('');
              }
            }}
          />
          <button
            className="btn btn-sm"
            onClick={() => setPickerOpen((v) => !v)}
            disabled={!tagGroups.length}
            aria-expanded={pickerOpen}
            title={signedIn ? undefined : 'The station’s own tags are listed once you are signed in'}
          >
            {pickerOpen ? 'Hide tags' : 'Browse tags'}
          </button>
        </div>
        {pickerOpen && (
          <div className="publish-tags">
            {tagGroups.map((g) => (
              <div key={g.name}>
                <div className="field-label">{g.name}</div>
                <div className="chips">
                  {g.subTags.map((t) => (
                    <button key={t} className="chip" aria-pressed={tags.includes(t)} onClick={() => (tags.includes(t) ? setTags(tags.filter((x) => x !== t)) : addTag(t))}>
                      {t}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="field">
        <label>Preview video <span className="muted">· needed for dynamic (animated) themes. MP4 up to 20 MB, recorded on a Xiaomi phone; seconds 4–8 become the preview.</span></label>
        <div className="row">
          <button
            className="btn btn-sm"
            disabled={uploadingVideo || !signedIn}
            title={signedIn ? undefined : 'Sign in first: the video is uploaded right away'}
            onClick={async () => {
              const picked = await openDialog({ filters: [{ name: 'MP4 video', extensions: ['mp4'] }] });
              if (typeof picked === 'string') void uploadVideo(picked);
            }}
          >
            {uploadingVideo ? <Loader2 className="spin" /> : <Film />} {uploadingVideo ? `Uploading${progress?.total ? ` ${Math.round((progress.sent / progress.total) * 100)}%` : '…'}` : gifUrl ? 'Replace video…' : 'Add video…'}
          </button>
          {gifUrl && (
            <>
              <img src={gifUrl} alt="Preview" className="publish-gif" />
              <button className="btn btn-sm btn-icon" aria-label="Remove video" onClick={() => usePublish.setState({ gifUrl: null })}><X /></button>
            </>
          )}
        </div>
      </div>
      <div className="field">
        <label>Note for the reviewer <span className="muted">· optional</span></label>
        <textarea className="textarea" rows={2} {...field('talkToUs')} maxLength={1000} placeholder="Special features, anything the reviewer should know" />
      </div>
      <StepNav next={() => setStep('proof')} nextDisabled={problems.length > 0} hint={problems.length ? `Still needed: ${problems.join(', ')}.` : undefined} />
    </>
  );
}

function ProofStep() {
  const info = usePublish((s) => s.proofInfo);
  const excludedArtwork = usePublish((s) => s.excludedArtwork);
  const withArtwork = usePublish(artworkIncluded);
  const extraEntries = usePublish((s) => s.extraEntries);
  const excludedExtra = usePublish((s) => s.excludedExtra);
  const sources = usePublish((s) => s.sources);
  const workingFiles = usePublish((s) => s.workingFiles);
  const aiText = usePublish((s) => s.aiText);
  const processNote = usePublish((s) => s.process);
  const ownProof = usePublish((s) => s.ownProof);
  const goneFiles = usePublish((s) => s.goneFiles);
  const signedIn = useStore((s) => !!s.designer?.signedIn);
  const ready = useReadiness();
  useEffect(() => void refreshProofInfo(), []);
  const chosen = ticked({ extraEntries, excludedExtra });
  const hasSource = chosen.some((e) => e.source);
  const artwork = useMemo(() => (info?.artwork ?? []).map((f) => ({ key: f.path, rel: f.path, size: f.size })), [info]);
  const extras = useMemo(() => extraEntries.map((e) => ({ key: e.path, rel: e.rel, size: e.size, root: e.root, tag: proofTag(e) })), [extraEntries]);
  const artTicked = artwork.filter((f) => !excludedArtwork.includes(f.key));

  const pick = async (directory: boolean) => {
    const picked = await openDialog(
      directory
        ? { directory: true, multiple: true, title: 'Add folders: source files, licences, consent forms…' }
        : { multiple: true, title: 'Add files: source files, licences, consent forms…' },
    );
    const list = Array.isArray(picked) ? picked : typeof picked === 'string' ? [picked] : [];
    if (list.length) await addProofPaths(list);
  };

  const files = (
    <div className="field">
      <div className="row">
        <label className="field-label grow">{ownProof ? 'Your proof of copyright' : 'Your source files'}</label>
        <button className="btn btn-sm" onClick={() => void pick(false)}>
          <Plus /> Add files…
        </button>
        <button className="btn btn-sm" onClick={() => void pick(true)}>
          <FolderPlus /> Add folder…
        </button>
      </div>
      <ProofTree
        entries={extras}
        excluded={excludedExtra}
        onToggle={(keys, include) => setProofIncluded('extra', keys, include)}
        onRemove={(root) => void removeProofRoot(root)}
        empty={
          ownProof
            ? 'Nothing added yet. Add your ZIP, or the files and folders to zip. Folders keep their structure; untick what you do not want.'
            : 'None added. Reviewers open the source file in Photoshop and check its layers, so a proof with only the theme’s own images is likely to be rejected. Add a few layered files of the main artwork, such as the lock screen and the clock.'
        }
      />
      {goneFiles.map((path) => (
        <div key={path} className="publish-callout is-warn">
          <AlertTriangle />
          <div className="grow">
            <b>{path.replace(/.*[\\/]/, '')}</b> can no longer be found at {path}. Add it again from where it is now.
          </div>
          <button className="btn btn-sm" onClick={() => void removeProofRoot(path)}>Forget it</button>
        </div>
      ))}
      {!ownProof && (
        <div className="field-hint">
          Also add licences for anything you did not make, and a screenshot of the image details for your own photos. If the design shows a real
          person, add their signed image-consent form and a photo of you holding your photo ID.
        </div>
      )}
    </div>
  );

  return (
    <>
      <h2>Proof of copyright</h2>
      <div className="segmented" role="group" aria-label="Proof of copyright">
        <button aria-pressed={!ownProof} onClick={() => usePublish.setState({ ownProof: false })}>
          Build it for me
        </button>
        <button aria-pressed={ownProof} onClick={() => usePublish.setState({ ownProof: true })}>
          Use my own files
        </button>
      </div>
      <p className="muted publish-lead">
        {ownProof
          ? 'Xiaomi gets exactly what you tick below and nothing else: no declaration, no third-party list, no artwork. A single ZIP is sent as it is; anything else is zipped together as it is, folders included.'
          : 'Xiaomi asks for one ZIP that shows the theme is yours. The app builds it when you submit: one folder with your source files and a short copyright declaration next to them.'}
      </p>

      <ReviewNotes addable={false} />
      <div className="field">
        <div className="row">
          <label className="field-label grow">What the reviewer will look for</label>
          <button className="btn-link" onClick={() => void openUrl('https://zhuti.designer.intl.xiaomi.com/docs/proof-of-copyright-example')}>
            Xiaomi’s examples
          </button>
        </div>
        <ProofChecks ready={ready} />
      </div>
      {!ownProof && info && info.attributions.length > 0 && <Disclosure attributions={info.attributions} />}

      {files}

      {!ownProof && (
        <>
          {!hasSource && <div className="field">
            <label className="field-label">No source file added</label>
            <div className="segmented" role="group" aria-label="Working files">
              <button aria-pressed={workingFiles === 'included'} onClick={() => usePublish.setState({ workingFiles: 'included' })}>
                Not stated
              </button>
              <button aria-pressed={workingFiles === 'missing'} onClick={() => usePublish.setState({ workingFiles: 'missing' })}>
                Deleted or lost
              </button>
              <button aria-pressed={workingFiles === 'none'} onClick={() => usePublish.setState({ workingFiles: 'none' })}>
                Never made
              </button>
            </div>
            <div className="field-hint">The declaration says this archive has no layered files, and why if you tell it.</div>
          </div>}

          <div className="field">
            <label>
              Made with generative AI <span className="muted">· optional</span>
            </label>
            <textarea
              className="textarea"
              rows={3}
              value={aiText}
              onChange={(e) => usePublish.setState({ aiText: e.target.value })}
              placeholder={'Wallpaper: Midjourney v6 from my prompt, repainted in Photoshop\nIcons: generated with DALL·E, then redrawn in Illustrator'}
            />
            <div className="field-hint">
              Say which elements were generated, with which tool, and what you changed. Printed in the declaration. If this is
              empty and nothing else is disclosed, the declaration says no AI was used.
            </div>
          </div>

          <div className="field">
            <label>
              How the theme was made <span className="muted">· optional</span>
            </label>
            <textarea
              className="textarea"
              rows={3}
              value={processNote}
              onChange={(e) => usePublish.setState({ process: e.target.value })}
              placeholder={'Drew the landscape in Procreate, built the icon tiles in Figma, kept the layers in Lockscreen.psd…'}
            />
            <div className="field-hint">
              Printed at the top of the declaration. Say what you made, with which tools, and what your source files show.
            </div>
          </div>

          <div className="field">
            <label>
              Third-party or free-licensed material <span className="muted">· optional</span>
            </label>
            <textarea
              className="textarea"
              rows={3}
              value={sources}
              onChange={(e) => usePublish.setState({ sources: e.target.value })}
              placeholder={'Background photo: Unsplash, https://unsplash.com/photos/…, Unsplash License (commercial use allowed)\nFont: Inter, SIL Open Font License 1.1'}
            />
            <div className="field-hint">Give the website link: reviewers open it to check the licence. Also list anything you took from another theme; material the app recognises is added automatically.</div>
          </div>

          <div className="field">
            <div className="row">
              <label className="row grow">
                <input type="checkbox" checked={withArtwork} onChange={(e) => usePublish.setState({ includeArtwork: e.target.checked })} />
                Also include the theme’s images
              </label>
              {withArtwork && info && (
                <span className="muted">
                  {plural(artTicked.length, 'image')}, {formatBytes(artTicked.reduce((n, f) => n + f.size, 0))}
                </span>
              )}
            </div>
            <div className="field-hint">
              Xiaomi already has them in the theme, and they do not show who made it. Best left out when you have source files.
            </div>
            {withArtwork && (
              <ProofTree
                entries={artwork}
                excluded={excludedArtwork}
                onToggle={(keys, include) => setProofIncluded('artwork', keys, include)}
                empty={info ? 'This theme has no images.' : 'Looking through the theme…'}
              />
            )}
          </div>
        </>
      )}

      <ProofOutline />

      <StepNav
        back="details"
        next={() => setStep(signedIn ? 'submit' : 'account')}
        nextLabel={signedIn ? undefined : 'Sign in to submit'}
        nextDisabled={ownProof && chosen.length === 0}
        hint={ownProof && chosen.length === 0 ? 'Tick at least one file, or switch to “Build it for me”.' : undefined}
      />
    </>
  );
}

/** Exactly what Xiaomi gets: every file of the ZIP and the declaration as it will read. */
function ProofOutline() {
  const outline = usePublish((s) => s.outline);
  // Anything that changes the ZIP changes this.
  const key = usePublish(proofKey);
  const project = useStore((s) => s.project);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => void loadOutline(), 300);
    return () => clearTimeout(timer);
  }, [key, project]);
  const entries = useMemo(
    () => (outline?.entries ?? []).map((e) => ({ key: e.name, rel: e.name, size: e.size, tag: e.kind === 'declaration' || e.kind === 'sources' ? { text: 'written for you', tone: 'plain' as const } : proofTag({ path: e.name, source: e.kind === 'source', layers: e.layers }) })),
    [outline],
  );
  return (
    <div className="field">
      <div className="row">
        <button className="proof-outline-head grow" aria-expanded={open} disabled={!outline?.entries.length} onClick={() => setOpen((v) => !v)}>
          <ChevronRight className={open ? 'is-open' : ''} />
          <b>What will be sent</b>
          <span className="muted">{outline ? `${plural(outline.entries.length, 'file')}, ${formatBytes(outline.bytes)} before zipping` : 'Working it out…'}</span>
        </button>
        <button className="btn btn-sm" onClick={() => void exportProof()}>
          <FileArchive /> Export the ZIP…
        </button>
      </div>
      {open && outline && (
        <>
          <ProofTree entries={entries} />
          {outline.declaration && (
            <>
              <span className="field-hint">The declaration, made in your name. Read it before you send it.</span>
              <pre className="proof-declaration">{outline.declaration}</pre>
            </>
          )}
        </>
      )}
    </div>
  );
}

/** Material from other themes: disclosed in the proof without the user doing anything. */
function Disclosure({ attributions }: { attributions: NonNullable<ReturnType<typeof usePublish.getState>['proofInfo']>['attributions'] }) {
  const [open, setOpen] = useState(false);
  const files = attributions.reduce((n, a) => n + a.files, 0);
  return (
    <div className="publish-disclosure">
      <div className="row">
        <CircleCheck className="ok" />
        <div className="grow">
          <b>{plural(files, 'file')} from other themes will be disclosed automatically</b>
          <div className="muted">
            Found by comparing file contents with where they came from: {attributions.map((a) => `“${a.sourceTitle}”${a.sourceAuthor ? ` by ${a.sourceAuthor}` : ''}`).join(', ')}. SOURCES.txt lists each source and every affected file; nothing for you to fill in. Replace a file and it drops off this list.
          </div>
        </div>
        <button className="btn btn-sm" onClick={() => setOpen((v) => !v)} aria-expanded={open}>{open ? 'Hide files' : 'Show files'}</button>
      </div>
      {open && (
        <div className="publish-disclosure-list">
          {attributions.map((a) => (
            <div key={`${a.sourceTitle}|${a.origin}`}>
              <div className="field-label">{a.sourceTitle}{a.sourceAuthor ? ` · ${a.sourceAuthor}` : ''}{a.origin ? ` · ${a.origin}` : ''}</div>
              <ul>
                {a.paths.map((p) => <li key={p}>{p}</li>)}
              </ul>
            </div>
          ))}
        </div>
      )}
      <div className="field-hint">Xiaomi may still ask for the owner’s permission for reused artwork; if you have it, add it to your files.</div>
    </div>
  );
}

function SubmitStep() {
  const s = usePublish();
  const designer = useStore((st) => st.designer);
  const percent = s.progress?.total ? Math.round((s.progress.sent / s.progress.total) * 100) : null;
  const started = Object.values(s.tasks).some((t) => t !== 'idle');
  const ready = useReadiness();
  const stops = ready?.verdict.bad ?? 0;
  const entry = useStoreEntry();
  // The button is at the end of the page, how it goes is at the top.
  const top = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (s.running || s.taskError) top.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [s.running, s.taskError]);
  // Done without asking, but not without saying so.
  const auto = ready?.checks.flatMap((c) => c.auto ?? []) ?? [];

  return (
    <>
      <h2 ref={top}>Send {s.form.productName} {s.form.versionName}</h2>
      {started && (
        <ul className="publish-tasks">
          {TASKS.map((t) => {
            const state = s.tasks[t.id];
            return (
              <li key={t.id} className={`is-${state}`}>
                {state === 'done' ? <CircleCheck className="ok" /> : state === 'running' ? <Loader2 className="spin" /> : state === 'error' ? <CircleX className="err" /> : <span className="publish-task-dot" />}
                <span className="grow">{t.id === 'proof' && s.ownProof ? 'Prepare your proof of copyright' : t.label}</span>
                {state === 'running' && percent !== null && (t.id === 'package' || t.id === 'proofUpload') && (
                  <span className="muted">{percent >= 100 ? 'Processing…' : `${percent}%`}</span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {s.running && percent !== null && percent < 100 && (
        <div className="progress"><i style={{ width: `${percent}%` }} /></div>
      )}
      {s.taskError && <TaskError message={s.taskError} />}
      <WhichTheme />
      <WhatsNew />
      {!s.running && <ReadinessStrip full />}
      {!s.running && auto.length > 0 && (
        <div className="publish-auto">
          <b>When you send it, the app also:</b>
          <ul>
            {auto.map((text) => <li key={text}>{text}</li>)}
          </ul>
        </div>
      )}
      <div className="publish-summary">
        <div><span className="muted">Works on</span>{s.miuiVersion === 'V17' ? 'Xiaomi HyperOS 3' : s.miuiVersion === 'V12' ? 'MIUI 12' : 'Xiaomi HyperOS'}</div>
        <div><span className="muted">Designer</span>{s.form.designerName}{s.form.authorName !== s.form.designerName ? ` · author ${s.form.authorName}` : ''}</div>
        <div><span className="muted">Tags</span>{s.tags.join(', ')}</div>
        <div><span className="muted">Preview video</span>{s.gifUrl ? 'Added' : 'None'}</div>
        <div><span className="muted">Proof</span>{s.ownProof ? `Your own: ${plural(ticked(s).length, 'file')}, sent as they are` : `Built for you${ticked(s).length ? `, with ${plural(ticked(s).length, 'file')} of yours` : ''}${artworkIncluded(s) && (s.proofInfo?.artwork.length ?? 0) > s.excludedArtwork.length ? ' + the theme’s images' : ''}${s.workingFiles === 'missing' ? ' · working files unavailable' : s.workingFiles === 'none' ? ' · no working files' : ''}${s.aiText.trim() ? ' · AI use disclosed' : ''}`}</div>
        <div><span className="muted">Account</span>{designer?.nickname ?? '—'}</div>
      </div>
      {!s.running && (
        <div className="row publish-change">
          <button className="btn-link" onClick={() => setStep('details')}>Change store details</button>
          <button className="btn-link" onClick={() => setStep('proof')}>Change proof of copyright</button>
        </div>
      )}

      <div className="publish-nav">
        <button className="btn" onClick={() => setStep('proof')} disabled={s.running}>
          <ArrowLeft /> Back
        </button>
        <span className="grow muted">The theme is built from the open project, so unsaved changes are included.</span>
        <button className="btn btn-primary" onClick={() => void runPublish()} disabled={s.running || (!!entry && !s.separate && !canUpdate(entry))}>
          {s.running ? <Loader2 className="spin" /> : <Send />} {s.running ? 'Publishing…' : s.taskError ? 'Try again' : stops ? 'Submit anyway' : 'Submit for review'}
        </button>
      </div>
    </>
  );
}

/** What went wrong, in plain words where the app knows them, with what Xiaomi wrote kept at hand. */
function TaskError({ message }: { message: string }) {
  const known = explainRefusal(message);
  return (
    <div className="publish-callout is-err">
      <CircleX />
      <div className="grow">
        {known.map((r) => (
          <div key={r.text} className="publish-refusal">
            <b>{r.text}</b> {r.help}{' '}
            <button className="btn-link" onClick={() => runFix(r.to)}>{r.to === 'target' ? 'Made for' : 'Theme details'}</button>
          </div>
        ))}
        {known.length ? (
          <details>
            <summary>What Xiaomi wrote</summary>
            {message}
          </details>
        ) : (
          message
        )}
      </div>
    </div>
  );
}

function DoneStep() {
  const name = usePublish((s) => s.form.productName);
  // Getting it ready may have changed the theme's own details.
  const dirty = useStore((s) => !!s.project?.dirty);
  return (
    <div className="publish-signin">
      <PartyPopper className="publish-signin-icon ok" />
      <h2>{name} is submitted</h2>
      <p className="muted">
        Xiaomi reviews new themes, usually within a few working days. The status shows under Check & export and on the Design Station. If it is turned down, the
        reasons are kept here with the theme, and so is the proof of copyright for next time.
      </p>
      <div className="row">
        <button className="btn" onClick={() => void openUrl(STATION)}><ExternalLink /> Open Design Station</button>
        {dirty && (
          <button className="btn" onClick={() => runCommand('file.save')} title="Keeps what was sent, the new version number included, in your .mtz">
            <Save /> Save the theme
          </button>
        )}
        <button className="btn btn-primary" onClick={cancelPublishing}>Done</button>
      </div>
    </div>
  );
}
