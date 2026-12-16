import { useAssetTypes } from '../../lib/vocabulary';
import { Select } from '../../components/Select';
import { DateField } from '../../components/DateField';
import { InfoTip } from '../../components/InfoTip';
import { LanguagePicker } from '../../components/LanguagePicker';
import { TypePicker } from '../tagging/TypePicker';
import { SongField } from '../songs/SongField';
import { CONTENT_STAGES, carriesLanguage, familyOf } from '../../lib/assetTypes';
import type { Folder } from '../../lib/types';

/** What a folder's files start from. Blank is "the folder does not say". */
export interface FolderDetails {
  type: string;
  contentStage: string;
  shootDate: string;
  language: string;
  songId: string;
}
export const DETAIL_KEYS = ['type', 'contentStage', 'shootDate', 'language', 'songId'] as const;

export const NO_DETAILS: FolderDetails = { type: '', contentStage: '', shootDate: '', language: '', songId: '' };

export const detailsOf = (folder: Partial<Folder>): FolderDetails => ({
  type: folder.type ?? '',
  contentStage: folder.contentStage ?? '',
  shootDate: folder.shootDate ?? '',
  language: folder.language ?? '',
  songId: folder.songId ?? '',
});

/** What each is called in a sentence. */
export const DETAIL_LABEL: Record<keyof FolderDetails, string> = {
  type: 'content type', contentStage: 'content stage', shootDate: 'shoot date', language: 'language', songId: 'song',
};

const NOT_SET = 'Not set';
const STAGE_OPTIONS = [
  { value: '', label: NOT_SET, hint: 'Each file keeps its own', pinned: true },
  ...CONTENT_STAGES.map((s) => ({ value: s, label: s })),
];

/**
 * The details a file has, on a folder: the same fields as Edit file details.
 * None is required here — what the folder does not say is left to each file.
 */
export function FolderDetailsFields({
  value, onChange, tags, onTags, songTitle,
}: {
  value: FolderDetails;
  onChange: (patch: Partial<FolderDetails>) => void;
  tags: string[];
  onTags: (update: (prev: string[]) => string[]) => void;
  songTitle?: string | null;
}) {
  const { data: typeData } = useAssetTypes();
  const family = value.type ? typeData?.data.find((t) => t.type === value.type)?.family ?? familyOf(value.type) : null;
  // With no type the folder can hold anything, so its audio and video can still be given a language.
  const speaks = !family || carriesLanguage(family);

  return (
    <>
      <div className="row" style={{ gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <TypePicker
          value={value.type}
          onChange={(type) => onChange({ type })}
          label="Content type"
          emptyOption={{ label: NOT_SET, hint: 'Each file keeps its own' }}
          info="What the files in this folder are. It goes to the files it suits: a picture type to pictures, a video type to videos. A file of another kind keeps the type it has."
        />
        <div className="field" style={{ flex: '1 1 210px', minWidth: 190 }}>
          <div className="label-row">
            <label className="label">Content stage</label>
            <InfoTip label="About the folder’s content stage" className="sm" size={12}>
              <p>Where the files in this folder are in their life. Each starts at this stage, and can be moved on by itself with ⋮ → Edit file.</p>
              <p><b>Final approved</b> and <b>Published</b> count for Usage as they do on a file: every edit timeline and finished video in the folder becomes a final one.</p>
            </InfoTip>
          </div>
          <Select
            value={value.contentStage}
            onChange={(contentStage) => onChange({ contentStage })}
            options={STAGE_OPTIONS}
            ariaLabel="Content stage"
            keepOrder
          />
        </div>
      </div>

      <div className="row" style={{ gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <div className="field" style={{ flex: '1 1 210px', minWidth: 190 }}>
          <div className="label-row">
            <label className="label" htmlFor="folder-shoot-date">Shoot date</label>
            <InfoTip label="About the folder’s shoot date" className="sm" size={12}>
              <p>The day the files in this folder were shot or recorded.</p>
            </InfoTip>
          </div>
          <DateField
            id="folder-shoot-date"
            value={value.shootDate}
            onChange={(shootDate) => onChange({ shootDate })}
            ariaLabel="Shoot date"
            placeholder="Not set"
          />
        </div>
        {speaks && (
          <LanguagePicker
            value={value.language}
            onChange={(language) => onChange({ language })}
            placeholder="Not set"
            hint="The language of the audio and video in this folder. Pictures and documents have none."
          />
        )}
      </div>

      <SongField
        songId={value.songId}
        onSongId={(songId) => onChange({ songId })}
        tags={tags}
        onTags={onTags}
        currentTitle={songTitle}
        noneLabel="Not set"
        noneHint="Each file keeps its own"
        info={(
          <p>
            The song the files in this folder were made for. It tags them with it, and a song with a release in the catalogue
            also puts them on the release. A file that is already on a release stays on that one.
          </p>
        )}
      />
    </>
  );
}
