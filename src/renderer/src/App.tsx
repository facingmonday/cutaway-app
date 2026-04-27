import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import type {
  AppSettings,
  MediaItem,
  OutputFormat,
  PaginatedMediaResult,
  Project,
  ProjectWithClips,
  TrimMode,
  VideoItem,
} from '../../shared/types';

const minimumClipSeconds = 0.5;

const fallbackSettings: AppSettings = {
  defaultTrimStartSeconds: 2,
  defaultTrimEndSeconds: 2,
  outputFormat: '.mp4',
  trimMode: 'fast',
  autoAdvanceAfterTrim: true,
  autoAdvanceAfterSkip: true,
};

type DesktopPage = 'batch-trim' | 'projects' | 'media-gallery' | 'history' | 'preferences';
type PlaybackMode = 'normal' | 'range';

function App() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [activePage, setActivePage] = useState<DesktopPage>('batch-trim');
  const [projectName, setProjectName] = useState('');
  const [inputPath, setInputPath] = useState('');
  const [outputPath, setOutputPath] = useState('');
  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [activeProject, setActiveProject] = useState<ProjectWithClips | null>(null);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isReviewing, setIsReviewing] = useState(false);
  const [settings, setSettings] = useState<AppSettings>(fallbackSettings);
  const [isBusy, setIsBusy] = useState(false);
  const [playbackMode, setPlaybackMode] = useState<PlaybackMode>('normal');
  const [previewingVideoId, setPreviewingVideoId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  const currentVideo = videos[currentIndex];
  const isComplete = isReviewing && videos.length > 0 && currentIndex >= videos.length;
  const sameFolderSelected = Boolean(inputPath && outputPath && inputPath === outputPath);

  const counts = useMemo(() => {
    const trimmed = videos.filter((video) => video.status === 'trimmed').length;
    const skipped = videos.filter((video) => video.status === 'skipped').length;
    const errors = videos.filter((video) => video.status === 'error').length;
    return {
      trimmed,
      skipped,
      errors,
      remaining: videos.length - trimmed - skipped - errors,
    };
  }, [videos]);

  useEffect(() => {
    void window.desktopApi.loadSettings().then(setSettings).catch(() => setSettings(fallbackSettings));
    void window.desktopApi.listProjects().then(setProjects).catch(() => {
      setErrorMessage('Could not load saved projects.');
    });
  }, []);

  const refreshProjects = useCallback(async () => {
    const nextProjects = await window.desktopApi.listProjects();
    setProjects(nextProjects);
  }, []);

  const applyProject = useCallback((project: ProjectWithClips) => {
    setActiveProject(project);
    setProjectName(project.name);
    setInputPath(project.inputPath);
    setOutputPath(project.outputPath);
    setVideos([...project.clips]);
    setCurrentIndex(0);
    setIsReviewing(false);
    setStatusMessage(`${project.clips.length} persisted clip${project.clips.length === 1 ? '' : 's'} loaded.`);
  }, []);

  const createAndScanProject = useCallback(
    async (nextInputPath: string, nextOutputPath: string) => {
      flushSync(() => {
        setIsBusy(true);
        setErrorMessage('');
        setVideos([]);
        setCurrentIndex(0);
        setIsReviewing(false);
        setStatusMessage('Creating project and scanning for videos...');
      });

      try {
        const project = await window.desktopApi.createProject({
          inputPath: nextInputPath,
          outputPath: nextOutputPath,
          name: projectName.trim() || undefined,
        });
        const scannedProject = await window.desktopApi.scanProject(project.id);
        flushSync(() => {
          applyProject(scannedProject);
          setStatusMessage(`${scannedProject.clips.length} supported video${scannedProject.clips.length === 1 ? '' : 's'} found.`);
        });
        await refreshProjects();
        return scannedProject;
      } catch (error) {
        flushSync(() => {
          setVideos([]);
          setActiveProject(null);
          setErrorMessage(errorToMessage(error));
        });
        return null;
      } finally {
        flushSync(() => {
          setIsBusy(false);
        });
      }
    },
    [applyProject, projectName, refreshProjects],
  );

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((current) => {
      const next = { ...current, ...patch };
      void window.desktopApi.saveSettings(next).then(setSettings).catch(() => {
        setErrorMessage('Could not save settings.');
      });
      return next;
    });
  }, []);

  const patchCurrentVideo = useCallback((patch: Partial<VideoItem>) => {
    setVideos((current) => current.map((video, index) => (index === currentIndex ? { ...video, ...patch } : video)));
  }, [currentIndex]);

  const defaultRangeForDuration = useCallback(
    (duration: number) => {
      const defaultStart = settings.defaultTrimStartSeconds;
      const defaultEndTrim = settings.defaultTrimEndSeconds;

      if (duration <= defaultStart + defaultEndTrim + minimumClipSeconds) {
        return { trimStart: 0, trimEnd: duration };
      }

      return {
        trimStart: Math.min(defaultStart, duration - minimumClipSeconds),
        trimEnd: Math.max(defaultStart + minimumClipSeconds, duration - defaultEndTrim),
      };
    },
    [settings.defaultTrimEndSeconds, settings.defaultTrimStartSeconds],
  );

  const scanInputFolder = useCallback(async (folderPath: string) => {
    flushSync(() => {
      setIsBusy(true);
      setErrorMessage('');
      setVideos([]);
      setCurrentIndex(0);
      setIsReviewing(false);
      setStatusMessage('Scanning for videos...');
    });

    try {
      const result = await window.desktopApi.scanVideos(folderPath);
      flushSync(() => {
        setVideos([...result.videos]);
        setCurrentIndex(0);
        setIsReviewing(false);
        setStatusMessage(`${result.videos.length} supported video${result.videos.length === 1 ? '' : 's'} found.`);
      });
    } catch (error) {
      flushSync(() => {
        setVideos([]);
        setErrorMessage(errorToMessage(error));
      });
    } finally {
      flushSync(() => {
        setIsBusy(false);
      });
    }
  }, []);

  const selectInputFolder = async () => {
    const selected = await window.desktopApi.selectInputFolder();
    if (!selected) {
      return;
    }

    setInputPath(selected);
    if (outputPath) {
      await createAndScanProject(selected, outputPath);
      return;
    }

    setActiveProject(null);
    await scanInputFolder(selected);
  };

  const selectOutputFolder = async () => {
    const selected = await window.desktopApi.selectOutputFolder();
    if (selected) {
      setOutputPath(selected);
      if (inputPath) {
        await createAndScanProject(inputPath, selected);
      }
    }
  };

  const startReviewing = async () => {
    setErrorMessage('');
    if (!activeProject && inputPath && outputPath) {
      const project = await createAndScanProject(inputPath, outputPath);
      if (!project || project.clips.length === 0) {
        return;
      }
    }
    setIsReviewing(true);
    setCurrentIndex(0);
  };

  const openProject = useCallback(
    async (projectId: string) => {
      setIsBusy(true);
      setErrorMessage('');
      setStatusMessage('Loading project...');

      try {
        const project = await window.desktopApi.loadProject(projectId);
        applyProject(project);
        setCurrentIndex(resumeIndexForClips(project.clips));
        setIsReviewing(project.clips.length > 0);
        setActivePage('batch-trim');
        await refreshProjects();
      } catch (error) {
        setErrorMessage(errorToMessage(error));
      } finally {
        setIsBusy(false);
      }
    },
    [applyProject, refreshProjects],
  );

  const renameProject = useCallback(
    async (projectId: string, name: string) => {
      const trimmedName = name.trim();
      if (!trimmedName) {
        return;
      }

      const updatedProject = await window.desktopApi.updateProject({ projectId, name: trimmedName });
      setProjects((current) => current.map((project) => (project.id === updatedProject.id ? updatedProject : project)));
      setActiveProject((current) => (current?.id === updatedProject.id ? { ...updatedProject, clips: current.clips } : current));
      if (activeProject?.id === updatedProject.id) {
        setProjectName(updatedProject.name);
      }
    },
    [activeProject?.id],
  );

  const persistActiveProjectName = useCallback(async () => {
    const trimmedName = projectName.trim();
    if (!activeProject || !trimmedName || trimmedName === activeProject.name) {
      return;
    }

    try {
      await renameProject(activeProject.id, trimmedName);
      setStatusMessage('Project name saved.');
    } catch (error) {
      setErrorMessage(errorToMessage(error));
    }
  }, [activeProject, projectName, renameProject]);

  const reloadFolder = useCallback(async () => {
    if (activeProject) {
      setIsBusy(true);
      setErrorMessage('');
      setStatusMessage('Reloading project folder...');

      try {
        const project = await window.desktopApi.scanProject(activeProject.id);
        applyProject(project);
        await refreshProjects();
        setStatusMessage(`${project.clips.length} supported video${project.clips.length === 1 ? '' : 's'} found.`);
      } catch (error) {
        setErrorMessage(errorToMessage(error));
      } finally {
        setIsBusy(false);
      }
      return;
    }

    if (inputPath) {
      await scanInputFolder(inputPath);
    }
  }, [activeProject, applyProject, inputPath, refreshProjects, scanInputFolder]);

  const persistCurrentTrim = useCallback(() => {
    if (!currentVideo?.projectId || currentVideo.trimEnd == null) {
      return;
    }

    void window.desktopApi
      .updateClipTrim({
        clipId: currentVideo.id,
        trimStart: currentVideo.trimStart,
        trimEnd: currentVideo.trimEnd,
      })
      .catch(() => {
        setErrorMessage('Could not save trim points.');
      });
  }, [currentVideo]);

  const advance = useCallback(() => {
    persistCurrentTrim();
    setCurrentIndex((index) => Math.min(index + 1, videos.length));
  }, [persistCurrentTrim, videos.length]);

  const goBack = useCallback(() => {
    persistCurrentTrim();
    setCurrentIndex((index) => Math.max(index - 1, 0));
  }, [persistCurrentTrim]);

  const goNext = useCallback(() => {
    persistCurrentTrim();
    setCurrentIndex((index) => Math.min(index + 1, videos.length));
  }, [persistCurrentTrim, videos.length]);

  const seekTo = useCallback((seconds: number) => {
    if (videoRef.current && Number.isFinite(seconds)) {
      videoRef.current.currentTime = Math.max(0, seconds);
    }
  }, []);

  const seekAndPlay = useCallback((seconds: number) => {
    const video = videoRef.current;
    if (!video || !Number.isFinite(seconds)) {
      return;
    }

    video.currentTime = Math.max(0, seconds);
    void video.play().catch(() => {
      setErrorMessage('Playback could not start automatically.');
    });
  }, []);

  const setTrimStart = useCallback(
    (value: number) => {
      if (!currentVideo?.duration || currentVideo.trimEnd == null) {
        return;
      }

      const trimStart = clamp(value, 0, currentVideo.trimEnd - minimumClipSeconds);
      patchCurrentVideo({ trimStart });
      seekAndPlay(trimStart);
    },
    [currentVideo?.duration, currentVideo?.trimEnd, patchCurrentVideo, seekAndPlay],
  );

  const setTrimEnd = useCallback(
    (value: number) => {
      if (!currentVideo?.duration) {
        return;
      }

      const trimEnd = clamp(value, currentVideo.trimStart + minimumClipSeconds, currentVideo.duration);
      patchCurrentVideo({ trimEnd });
      seekAndPlay(Math.max(currentVideo.trimStart, trimEnd - 1));
    },
    [currentVideo?.duration, currentVideo?.trimStart, patchCurrentVideo, seekAndPlay],
  );

  const setTrimRange = useCallback(
    (nextStart: number, nextEnd: number) => {
      if (!currentVideo?.duration) {
        return;
      }

      const rangeDuration = Math.max(minimumClipSeconds, nextEnd - nextStart);
      const trimStart = clamp(nextStart, 0, currentVideo.duration - rangeDuration);
      const trimEnd = clamp(trimStart + rangeDuration, trimStart + minimumClipSeconds, currentVideo.duration);

      patchCurrentVideo({ trimStart, trimEnd });
      seekAndPlay(trimStart);
    },
    [currentVideo?.duration, patchCurrentVideo, seekAndPlay],
  );

  const resetTrimPoints = useCallback(() => {
    if (!currentVideo?.duration) {
      return;
    }

    const next = defaultRangeForDuration(currentVideo.duration);
    patchCurrentVideo(next);
    seekTo(next.trimStart);
  }, [currentVideo?.duration, defaultRangeForDuration, patchCurrentVideo, seekTo]);

  const onMetadataLoaded = () => {
    const duration = videoRef.current?.duration;
    if (!currentVideo || !duration || !Number.isFinite(duration)) {
      return;
    }

    if (currentVideo.duration == null || currentVideo.trimEnd == null || currentVideo.trimEnd === 0) {
      patchCurrentVideo({
        duration,
        ...defaultRangeForDuration(duration),
      });
    }
  };

  const prepareCompatiblePreview = useCallback(async () => {
    if (!currentVideo || currentVideo.isPreview || currentVideo.previewFailed || previewingVideoId === currentVideo.id) {
      return;
    }

    setPreviewingVideoId(currentVideo.id);
    setIsBusy(true);
    setErrorMessage('');
    setStatusMessage(`Preparing a compatible preview for ${currentVideo.fileName}...`);

    try {
      if (typeof window.desktopApi.createPreview !== 'function') {
        throw new Error('Electron preload is stale. Stop the dev app and run npm run dev again so the main/preload API reloads.');
      }

      const result = await window.desktopApi.createPreview(currentVideo.inputPath);
      patchCurrentVideo({
        videoUrl: result.videoUrl,
        isPreview: true,
        previewFailed: false,
        errorMessage: undefined,
      });
      setStatusMessage('Using a compatible preview. Trimming will still use the original file.');
    } catch (error) {
      const message = `Video failed to load, and preview generation failed: ${errorToMessage(error)}`;
      patchCurrentVideo({ previewFailed: true, status: 'error', errorMessage: message });
      setErrorMessage(message);
    } finally {
      setPreviewingVideoId(null);
      setIsBusy(false);
    }
  }, [currentVideo, patchCurrentVideo, previewingVideoId]);

  const togglePlayback = useCallback(() => {
    const video = videoRef.current;
    if (!video) {
      return;
    }

    if (video.paused) {
      void video.play();
    } else {
      video.pause();
    }
  }, []);

  const seekBy = useCallback(
    (delta: number) => {
      const video = videoRef.current;
      if (!video) {
        return;
      }

      seekTo(video.currentTime + delta);
    },
    [seekTo],
  );

  useEffect(() => {
    setPlaybackMode('normal');
  }, [currentVideo?.id]);

  const setStartToCurrentTime = useCallback(() => {
    setTrimStart(videoRef.current?.currentTime ?? 0);
  }, [setTrimStart]);

  const setEndToCurrentTime = useCallback(() => {
    setTrimEnd(videoRef.current?.currentTime ?? 0);
  }, [setTrimEnd]);

  const playFromTrimStart = useCallback(() => {
    if (!currentVideo) {
      return;
    }

    setPlaybackMode('normal');
    seekTo(currentVideo.trimStart);
    void videoRef.current?.play();
  }, [currentVideo, seekTo]);

  const playTrimRange = useCallback(() => {
    if (!currentVideo) {
      return;
    }

    setPlaybackMode('range');
    seekAndPlay(currentVideo.trimStart);
  }, [currentVideo, seekAndPlay]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !currentVideo?.trimEnd) {
      return;
    }

    const handleTrimEnd = () => {
      if (video.currentTime >= (currentVideo.trimEnd ?? Number.POSITIVE_INFINITY)) {
        if (playbackMode === 'range') {
          video.currentTime = currentVideo.trimStart;
          void video.play();
          return;
        }

        video.pause();
      }
    };

    video.addEventListener('timeupdate', handleTrimEnd);
    return () => video.removeEventListener('timeupdate', handleTrimEnd);
  }, [currentVideo?.trimEnd, currentVideo?.trimStart, currentVideo?.id, playbackMode]);

  const markSkipped = useCallback(async () => {
    if (!currentVideo || isBusy) {
      return;
    }

    setIsBusy(true);
    setErrorMessage('');

    try {
      if (currentVideo.projectId && currentVideo.trimEnd != null) {
        const updatedClip = await window.desktopApi.markClipSkipped({
          clipId: currentVideo.id,
          trimStart: currentVideo.trimStart,
          trimEnd: currentVideo.trimEnd,
        });
        patchCurrentVideo(updatedClip);
        await refreshProjects();
      } else {
        patchCurrentVideo({ status: 'skipped' });
      }

      setStatusMessage(`Skipped ${currentVideo.fileName}.`);
      if (settings.autoAdvanceAfterSkip) {
        advance();
      }
    } catch (error) {
      setErrorMessage(errorToMessage(error));
    } finally {
      setIsBusy(false);
    }
  }, [advance, currentVideo, isBusy, patchCurrentVideo, refreshProjects, settings.autoAdvanceAfterSkip]);

  const trimAndSave = useCallback(async () => {
    if (!currentVideo || currentVideo.duration == null || currentVideo.trimEnd == null || isBusy) {
      return;
    }

    const validationError = validateTrim(currentVideo);
    if (validationError) {
      setErrorMessage(validationError);
      return;
    }

    setIsBusy(true);
    setErrorMessage('');
    setStatusMessage(`Trimming ${currentVideo.fileName}...`);

    try {
      const result = await window.desktopApi.trimVideo({
        clipId: currentVideo.projectId ? currentVideo.id : undefined,
        inputPath: currentVideo.inputPath,
        outputDir: outputPath,
        startSeconds: currentVideo.trimStart,
        endSeconds: currentVideo.trimEnd,
        mode: settings.trimMode,
        outputFormat: settings.outputFormat,
      });

      patchCurrentVideo({ status: 'trimmed', outputPath: result.outputPath, errorMessage: undefined });
      await refreshProjects();
      setStatusMessage(`Saved ${result.outputPath}`);
      if (settings.autoAdvanceAfterTrim) {
        advance();
      }
    } catch (error) {
      const message = errorToMessage(error);
      if (currentVideo.projectId) {
        void window.desktopApi.markClipError({ clipId: currentVideo.id, errorMessage: message }).catch(() => undefined);
      }
      patchCurrentVideo({ status: 'error', errorMessage: message });
      setErrorMessage(message);
    } finally {
      setIsBusy(false);
    }
  }, [
    advance,
    currentVideo,
    isBusy,
    outputPath,
    patchCurrentVideo,
    refreshProjects,
    settings.autoAdvanceAfterTrim,
    settings.outputFormat,
    settings.trimMode,
  ]);

  const exportCurrentFrame = useCallback(async () => {
    if (!currentVideo || !outputPath || isBusy) {
      return;
    }

    const currentTime = videoRef.current?.currentTime ?? currentVideo.trimStart;
    setIsBusy(true);
    setErrorMessage('');
    setStatusMessage(`Exporting frame from ${currentVideo.fileName}...`);

    try {
      const result = await window.desktopApi.exportFrame({
        projectId: currentVideo.projectId,
        clipId: currentVideo.projectId ? currentVideo.id : undefined,
        inputPath: currentVideo.inputPath,
        outputDir: outputPath,
        timeSeconds: currentTime,
      });
      setStatusMessage(`Saved frame ${result.outputPath}`);
    } catch (error) {
      setErrorMessage(errorToMessage(error));
    } finally {
      setIsBusy(false);
    }
  }, [currentVideo, isBusy, outputPath]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        activePage !== 'batch-trim' ||
        !isReviewing ||
        isComplete ||
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLSelectElement
      ) {
        return;
      }

      if (event.key === ' ') {
        event.preventDefault();
        togglePlayback();
      } else if (event.key === 'ArrowLeft') {
        seekBy(-1);
      } else if (event.key === 'ArrowRight') {
        seekBy(1);
      } else if (event.key === '[') {
        setStartToCurrentTime();
      } else if (event.key === ']') {
        setEndToCurrentTime();
      } else if (event.key === 'Enter') {
        void trimAndSave();
      } else if (event.key.toLowerCase() === 's') {
        void markSkipped();
      } else if (event.key.toLowerCase() === 'b') {
        goBack();
      } else if (event.key.toLowerCase() === 'n') {
        goNext();
      } else if (event.key.toLowerCase() === 'r') {
        resetTrimPoints();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    goBack,
    goNext,
    activePage,
    isComplete,
    isReviewing,
    markSkipped,
    resetTrimPoints,
    seekBy,
    setEndToCurrentTime,
    setStartToCurrentTime,
    togglePlayback,
    trimAndSave,
  ]);

  if (activePage === 'projects') {
    return (
      <DesktopLayout activePage={activePage} onPageChange={setActivePage}>
        <ProjectsPage projects={projects} onOpenProject={openProject} onRenameProject={renameProject} />
      </DesktopLayout>
    );
  }

  if (activePage === 'media-gallery') {
    return (
      <DesktopLayout activePage={activePage} onPageChange={setActivePage}>
        <MediaGalleryPage projects={projects} />
      </DesktopLayout>
    );
  }

  if (activePage !== 'batch-trim') {
    return (
      <DesktopLayout activePage={activePage} onPageChange={setActivePage}>
        <PlaceholderPage page={activePage} />
      </DesktopLayout>
    );
  }

  if (isComplete) {
    return (
      <DesktopLayout activePage={activePage} onPageChange={setActivePage}>
        <div className="app-shell centered">
          <section className="completion page-section">
            <p className="eyebrow">Review complete</p>
            <h1>All videos reviewed</h1>
            <div className="stats-grid">
              <Stat label="Processed" value={videos.length} />
              <Stat label="Trimmed" value={counts.trimmed} />
              <Stat label="Skipped" value={counts.skipped} />
              <Stat label="Errors" value={counts.errors} />
            </div>
            <p className="path-line">{outputPath}</p>
            <div className="button-row">
              <button onClick={() => void window.desktopApi.openPath(outputPath)}>Open Output Folder</button>
              <button onClick={() => setCurrentIndex(0)}>Start Over</button>
              <button
                onClick={() => {
                  setIsReviewing(false);
                  setVideos([]);
                  setActiveProject(null);
                  setProjectName('');
                  setInputPath('');
                  setOutputPath('');
                  setStatusMessage('');
                }}
              >
                Choose New Folders
              </button>
            </div>
          </section>
        </div>
      </DesktopLayout>
    );
  }

  if (!isReviewing) {
    return (
      <DesktopLayout activePage={activePage} onPageChange={setActivePage}>
        <div className="app-shell centered">
          <section className="start-panel page-section">
            <p className="eyebrow">Desktop batch trimming</p>
            <h1>Edit videos fast.</h1>
            <p className="lede">
              Pick an input folder and output folder, then review each supported video with quick keyboard shortcuts and FFmpeg trimming.
            </p>

            <label className="project-name-field">
              Project name
              <input
                type="text"
                value={projectName}
                placeholder="Optional project name"
                onBlur={() => void persistActiveProjectName()}
                onChange={(event) => setProjectName(event.target.value)}
              />
            </label>

            <div className="folder-grid">
              <FolderCard title="Input directory" pathValue={inputPath} buttonLabel="Select Input Folder" onSelect={selectInputFolder} />
              <FolderCard title="Output directory" pathValue={outputPath} buttonLabel="Select Output Folder" onSelect={selectOutputFolder} />
            </div>

            <div className="scan-card">
              <strong>{videos.length} videos found</strong>
              <span>Supported: .mp4, .mov, .m4v, .webm</span>
              {inputPath && videos.length === 0 && <span className="warning">No supported videos were found in the input folder.</span>}
              {sameFolderSelected && <span className="warning">Choose a different output folder so originals stay separate.</span>}
            </div>

            <SettingsPanel settings={settings} onChange={updateSettings} />

            <button className="primary wide" disabled={!inputPath || !outputPath || videos.length === 0 || sameFolderSelected || isBusy} onClick={() => void startReviewing()}>
              Start Reviewing
            </button>

            <Messages statusMessage={statusMessage} errorMessage={errorMessage} />
          </section>
        </div>
      </DesktopLayout>
    );
  }

  if (!currentVideo) {
    return (
      <DesktopLayout activePage={activePage} onPageChange={setActivePage}>
        <PlaceholderPage page="batch-trim" />
      </DesktopLayout>
    );
  }

  const duration = currentVideo.duration ?? 0;
  const trimEnd = currentVideo.trimEnd ?? duration;
  const selectedDuration = Math.max(0, trimEnd - currentVideo.trimStart);
  const canTrim = Boolean(outputPath && duration && trimEnd > currentVideo.trimStart && selectedDuration >= minimumClipSeconds);

  return (
    <DesktopLayout activePage={activePage} onPageChange={setActivePage}>
      <div className="app-shell review-shell">
        <section className="video-panel">
          <div className="review-header">
            <div>
              <p className="eyebrow">
                {Math.min(currentIndex + 1, videos.length)} of {videos.length}
              </p>
              <h1>{currentVideo.fileName}</h1>
            </div>
            <div className="button-row compact">
              <button onClick={() => void reloadFolder()} disabled={isBusy}>
                Reload Folder
              </button>
              <button onClick={() => void window.desktopApi.openPath(outputPath)}>Open Output Folder</button>
            </div>
          </div>

          <video
            ref={videoRef}
            src={currentVideo.videoUrl}
            controls
            onLoadedMetadata={onMetadataLoaded}
            onError={() => void prepareCompatiblePreview()}
          />

          <div className="metrics-grid">
            <Stat label="Duration" value={formatTime(duration)} />
            <Stat label="Start" value={formatTime(currentVideo.trimStart)} />
            <Stat label="End" value={formatTime(trimEnd)} />
            <Stat label="Clip" value={formatTime(selectedDuration)} />
          </div>

          <RangeSlider
            duration={duration}
            start={currentVideo.trimStart}
            end={trimEnd}
            onStartChange={setTrimStart}
            onEndChange={setTrimEnd}
            onRangeChange={setTrimRange}
          />

          <div className="button-row">
            <button onClick={() => seekBy(-1)}>Jump Back 1s</button>
            <button onClick={() => seekBy(1)}>Jump Forward 1s</button>
            <button onClick={setStartToCurrentTime}>Set Start [</button>
            <button onClick={setEndToCurrentTime}>Set End ]</button>
            <button onClick={playFromTrimStart}>Play From Start</button>
            <button onClick={playTrimRange}>Play Range</button>
            <button onClick={resetTrimPoints}>Reset</button>
            <button onClick={() => void exportCurrentFrame()} disabled={!outputPath || isBusy}>
              Export Frame
            </button>
          </div>

          <div className="button-row action-row">
            <button onClick={goBack} disabled={currentIndex === 0 || isBusy}>
              Back
            </button>
            <button className="danger" onClick={() => void markSkipped()} disabled={isBusy}>
              Skip
            </button>
            <button onClick={goNext} disabled={currentIndex >= videos.length - 1 || isBusy}>
              Next
            </button>
            <button className="primary" onClick={() => void trimAndSave()} disabled={!canTrim || isBusy}>
              {isBusy ? 'Working...' : 'Trim & Save'}
            </button>
          </div>

          <Messages statusMessage={statusMessage} errorMessage={errorMessage || currentVideo.errorMessage || ''} />
        </section>

        <aside className="sidebar">
          <h2>Queue</h2>
          <div className="stats-grid sidebar-stats">
            <Stat label="Trimmed" value={counts.trimmed} />
            <Stat label="Skipped" value={counts.skipped} />
            <Stat label="Errors" value={counts.errors} />
            <Stat label="Remaining" value={counts.remaining} />
          </div>
          <SettingsPanel settings={settings} onChange={updateSettings} compact />
          <div className="queue-list">
            {videos.map((video, index) => (
              <button
                className={`queue-item ${index === currentIndex ? 'active' : ''} ${video.status}`}
                key={video.id}
                onClick={() => setCurrentIndex(index)}
              >
                <span>{video.fileName}</span>
                <small>{video.status}</small>
              </button>
            ))}
          </div>
        </aside>
      </div>
    </DesktopLayout>
  );
}

function DesktopLayout({
  activePage,
  onPageChange,
  children,
}: {
  activePage: DesktopPage;
  onPageChange: (page: DesktopPage) => void;
  children: ReactNode;
}) {
  const menuItems: Array<{ id: DesktopPage; label: string; description: string }> = [
    { id: 'batch-trim', label: 'Desktop Batch Trimming', description: 'Review and trim local clips' },
    { id: 'projects', label: 'Projects', description: 'Saved batches coming soon' },
    { id: 'media-gallery', label: 'Media Gallery', description: 'Generated videos and frames' },
    { id: 'history', label: 'History', description: 'Recent exports placeholder' },
    { id: 'preferences', label: 'Preferences', description: 'Account and app settings' },
  ];

  return (
    <main className="desktop-app">
      <aside className="app-menu">
        <div className="traffic-lights" aria-hidden="true">
          <span />
          <span />
          <span />
        </div>

        <section className="account-card">
          <div className="avatar-placeholder">JP</div>
          <div>
            <strong>Guest User</strong>
            <span>Sign in placeholder</span>
          </div>
        </section>

        <nav className="menu-list" aria-label="Application sections">
          {menuItems.map((item) => (
            <button
              className={`menu-item ${activePage === item.id ? 'active' : ''}`}
              key={item.id}
              onClick={() => onPageChange(item.id)}
            >
              <span>{item.label}</span>
              <small>{item.description}</small>
            </button>
          ))}
        </nav>

        <div className="menu-footer">
          <span>Local desktop mode</span>
          <small>No cloud sync connected</small>
        </div>
      </aside>

      <section className="desktop-content">{children}</section>
    </main>
  );
}

function ProjectsPage({
  projects,
  onOpenProject,
  onRenameProject,
}: {
  projects: Project[];
  onOpenProject: (projectId: string) => void | Promise<void>;
  onRenameProject: (projectId: string, name: string) => void | Promise<void>;
}) {
  return (
    <div className="app-shell">
      <section className="placeholder-panel page-section">
        <p className="eyebrow">Projects</p>
        <h1>Recent trimming projects.</h1>
        <p className="lede">Resume a saved folder pair and continue reviewing clips where you left off.</p>

        {projects.length === 0 ? (
          <div className="empty-state">
            <strong>No saved projects yet</strong>
            <span>Create one from Desktop Batch Trimming by choosing input and output folders.</span>
          </div>
        ) : (
          <div className="projects-list">
            {projects.map((project) => (
              <ProjectCard key={project.id} project={project} onOpenProject={onOpenProject} onRenameProject={onRenameProject} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function ProjectCard({
  project,
  onOpenProject,
  onRenameProject,
}: {
  project: Project;
  onOpenProject: (projectId: string) => void | Promise<void>;
  onRenameProject: (projectId: string, name: string) => void | Promise<void>;
}) {
  const [draftName, setDraftName] = useState(project.name);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    setDraftName(project.name);
  }, [project.name]);

  const saveName = async () => {
    const trimmedName = draftName.trim();
    if (!trimmedName || trimmedName === project.name) {
      setDraftName(project.name);
      return;
    }

    setIsSaving(true);
    try {
      await onRenameProject(project.id, trimmedName);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="project-card">
      <span>
        <label className="project-card-name">
          Project name
          <input
            type="text"
            value={draftName}
            onBlur={() => void saveName()}
            onChange={(event) => setDraftName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.currentTarget.blur();
              }
            }}
          />
        </label>
        <small>{project.inputPath}</small>
      </span>
      <span className="project-meta">
        <small>{project.outputPath}</small>
        <small>Last opened {formatDate(project.lastOpenedAt ?? project.updatedAt)}</small>
        <button onClick={() => void onOpenProject(project.id)} disabled={isSaving}>
          Open
        </button>
      </span>
    </div>
  );
}

function MediaGalleryPage({ projects }: { projects: Project[] }) {
  const [projectId, setProjectId] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(24);
  const [mediaResult, setMediaResult] = useState<PaginatedMediaResult>({ items: [], total: 0, page: 1, pageSize: 24 });
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [isLoading, setIsLoading] = useState(false);

  const totalPages = Math.max(1, Math.ceil(mediaResult.total / mediaResult.pageSize));
  const viewerItem = viewerIndex == null ? null : mediaResult.items[viewerIndex] ?? null;

  const loadMedia = useCallback(async () => {
    setIsLoading(true);
    setErrorMessage('');

    try {
      const result = await window.desktopApi.listMedia({
        projectId: projectId || null,
        page,
        pageSize,
      });
      setMediaResult(result);
      setSelectedIds((current) => new Set([...current].filter((id) => result.items.some((item) => item.id === id))));
      setViewerIndex((current) => (current != null && current >= result.items.length ? null : current));
    } catch (error) {
      setErrorMessage(errorToMessage(error));
    } finally {
      setIsLoading(false);
    }
  }, [page, pageSize, projectId]);

  useEffect(() => {
    void loadMedia();
  }, [loadMedia]);

  useEffect(() => {
    setPage(1);
    setSelectedIds(new Set());
    setViewerIndex(null);
  }, [projectId, pageSize]);

  useEffect(() => {
    if (!viewerItem) {
      return;
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setViewerIndex(null);
      } else if (event.key === 'ArrowLeft') {
        setViewerIndex((index) => (index == null ? index : Math.max(0, index - 1)));
      } else if (event.key === 'ArrowRight') {
        setViewerIndex((index) => (index == null ? index : Math.min(mediaResult.items.length - 1, index + 1)));
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mediaResult.items.length, viewerItem]);

  const toggleSelected = (mediaId: string) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(mediaId)) {
        next.delete(mediaId);
      } else {
        next.add(mediaId);
      }
      return next;
    });
  };

  const deleteSelected = async (mediaIds = [...selectedIds]) => {
    if (mediaIds.length === 0) {
      return;
    }

    setIsLoading(true);
    setErrorMessage('');
    try {
      const result = await window.desktopApi.deleteMedia({ mediaIds });
      setSelectedIds(new Set());
      setViewerIndex(null);
      setStatusMessage(`Deleted ${result.deleted} item${result.deleted === 1 ? '' : 's'}.`);
      if (result.failed.length > 0) {
        setErrorMessage(`${result.failed.length} item${result.failed.length === 1 ? '' : 's'} could not be deleted.`);
      }
      await loadMedia();
    } catch (error) {
      setErrorMessage(errorToMessage(error));
    } finally {
      setIsLoading(false);
    }
  };

  const exportSelected = async (mediaIds = [...selectedIds]) => {
    if (mediaIds.length === 0) {
      return;
    }

    setIsLoading(true);
    setErrorMessage('');
    try {
      const result = await window.desktopApi.exportMedia({ mediaIds });
      setStatusMessage(`Exported ${result.exported.length} item${result.exported.length === 1 ? '' : 's'}.`);
      if (result.failed.length > 0) {
        setErrorMessage(`${result.failed.length} item${result.failed.length === 1 ? '' : 's'} could not be exported.`);
      }
    } catch (error) {
      setErrorMessage(errorToMessage(error));
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="app-shell">
      <section className="page-section media-gallery-page">
        <div className="review-header">
          <div>
            <p className="eyebrow">Media Gallery</p>
            <h1>Generated media.</h1>
            <p className="lede">Browse trimmed videos and exported frames across projects.</p>
          </div>
          <div className="media-filters">
            <label>
              Project
              <select value={projectId} onChange={(event) => setProjectId(event.target.value)}>
                <option value="">All projects</option>
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Page size
              <select value={pageSize} onChange={(event) => setPageSize(Number(event.target.value))}>
                <option value={12}>12</option>
                <option value={24}>24</option>
                <option value={48}>48</option>
              </select>
            </label>
          </div>
        </div>

        {selectedIds.size > 0 && (
          <div className="bulk-toolbar">
            <strong>{selectedIds.size} selected</strong>
            <button onClick={() => void exportSelected()} disabled={isLoading}>
              Export
            </button>
            <button className="danger" onClick={() => void deleteSelected()} disabled={isLoading}>
              Delete
            </button>
            <button onClick={() => setSelectedIds(new Set())}>Clear</button>
          </div>
        )}

        <Messages statusMessage={statusMessage || (isLoading ? 'Loading media...' : '')} errorMessage={errorMessage} />

        {mediaResult.items.length === 0 ? (
          <div className="empty-state">
            <strong>No media found</strong>
            <span>Trim a clip or export a frame to add generated media here.</span>
          </div>
        ) : (
          <div className="media-grid">
            {mediaResult.items.map((item, index) => (
              <article className={`media-tile ${selectedIds.has(item.id) ? 'selected' : ''}`} key={item.id}>
                <button className="media-thumb" onClick={() => setViewerIndex(index)}>
                  {item.kind === 'trimmed-video' ? (
                    <>
                      <img alt="" src={item.thumbnailUrl} />
                      <span className="media-badge">Video</span>
                    </>
                  ) : (
                    <img alt="" src={item.thumbnailUrl} />
                  )}
                </button>
                <label className="media-select">
                  <input type="checkbox" checked={selectedIds.has(item.id)} onChange={() => toggleSelected(item.id)} />
                  <span>{item.fileName}</span>
                </label>
              </article>
            ))}
          </div>
        )}

        <div className="pagination-row">
          <button disabled={page <= 1 || isLoading} onClick={() => setPage((value) => Math.max(1, value - 1))}>
            Previous
          </button>
          <span>
            Page {mediaResult.page} of {totalPages} ({mediaResult.total} items)
          </span>
          <button disabled={page >= totalPages || isLoading} onClick={() => setPage((value) => Math.min(totalPages, value + 1))}>
            Next
          </button>
        </div>
      </section>

      {viewerItem && (
        <MediaViewer
          item={viewerItem}
          canGoNext={viewerIndex != null && viewerIndex < mediaResult.items.length - 1}
          canGoPrevious={viewerIndex != null && viewerIndex > 0}
          onClose={() => setViewerIndex(null)}
          onDelete={() => {
            void deleteSelected([viewerItem.id]);
          }}
          onExport={() => void exportSelected([viewerItem.id])}
          onNext={() => setViewerIndex((index) => (index == null ? index : Math.min(mediaResult.items.length - 1, index + 1)))}
          onOpen={() => void window.desktopApi.openMedia(viewerItem.id)}
          onPrevious={() => setViewerIndex((index) => (index == null ? index : Math.max(0, index - 1)))}
        />
      )}
    </div>
  );
}

function MediaViewer({
  item,
  canGoNext,
  canGoPrevious,
  onClose,
  onDelete,
  onExport,
  onNext,
  onOpen,
  onPrevious,
}: {
  item: MediaItem;
  canGoNext: boolean;
  canGoPrevious: boolean;
  onClose: () => void;
  onDelete: () => void;
  onExport: () => void;
  onNext: () => void;
  onOpen: () => void;
  onPrevious: () => void;
}) {
  return (
    <div className="media-viewer-backdrop" role="dialog" aria-modal="true">
      <section className="media-viewer">
        <div className="media-viewer-preview">
          {item.kind === 'trimmed-video' ? <video src={item.mediaUrl} controls /> : <img alt={item.fileName} src={item.mediaUrl} />}
        </div>
        <aside className="media-viewer-details">
          <div className="review-header">
            <div>
              <p className="eyebrow">{item.kind === 'trimmed-video' ? 'Trimmed Video' : 'Exported Frame'}</p>
              <h2>{item.fileName}</h2>
            </div>
            <button onClick={onClose}>Close</button>
          </div>
          <dl className="details-list">
            <dt>Path</dt>
            <dd>{item.filePath}</dd>
            <dt>Created</dt>
            <dd>{formatDate(item.createdAt)}</dd>
            <dt>Size</dt>
            <dd>{formatBytes(item.fileSize)}</dd>
            {item.duration != null && (
              <>
                <dt>Duration</dt>
                <dd>{formatTime(item.duration)}</dd>
              </>
            )}
            {item.sourceTime != null && (
              <>
                <dt>Source Time</dt>
                <dd>{formatTime(item.sourceTime)}</dd>
              </>
            )}
          </dl>
          <div className="button-row">
            <button onClick={onPrevious} disabled={!canGoPrevious}>
              Previous
            </button>
            <button onClick={onNext} disabled={!canGoNext}>
              Next
            </button>
            <button onClick={onOpen}>Open</button>
            <button onClick={onExport}>Export</button>
            <button className="danger" onClick={onDelete}>
              Delete
            </button>
          </div>
        </aside>
      </section>
    </div>
  );
}

function PlaceholderPage({ page }: { page: DesktopPage }) {
  const copy: Record<DesktopPage, { eyebrow: string; title: string; body: string }> = {
    'batch-trim': {
      eyebrow: 'Desktop batch trimming',
      title: 'Choose folders to start a trimming session.',
      body: 'Select the Desktop Batch Trimming menu item to review, trim, save, and skip clips in a local folder queue.',
    },
    projects: {
      eyebrow: 'Projects',
      title: 'Saved trimming projects will live here.',
      body: 'This placeholder makes room for resumable batches, saved folder pairs, and project-specific presets later.',
    },
    'media-gallery': {
      eyebrow: 'Media Gallery',
      title: 'Generated media will appear here.',
      body: 'Browse trimmed videos and exported still frames with project filters, pagination, and bulk actions.',
    },
    history: {
      eyebrow: 'History',
      title: 'Recent exports and skipped videos will appear here.',
      body: 'A future history view can show completed trims, output locations, and quick links back to previous folders.',
    },
    preferences: {
      eyebrow: 'Preferences',
      title: 'Account and application settings.',
      body: 'This is a placeholder for login, profile, keyboard shortcuts, default trim values, and export preferences.',
    },
  };

  const content = copy[page];

  return (
    <div className="app-shell centered">
      <section className="placeholder-panel page-section">
        <p className="eyebrow">{content.eyebrow}</p>
        <h1>{content.title}</h1>
        <p className="lede">{content.body}</p>
      </section>
    </div>
  );
}

interface FolderCardProps {
  title: string;
  pathValue: string;
  buttonLabel: string;
  onSelect: () => void | Promise<void>;
}

function FolderCard({ title, pathValue, buttonLabel, onSelect }: FolderCardProps) {
  return (
    <div className="folder-card">
      <h2>{title}</h2>
      <p>{pathValue || 'No folder selected'}</p>
      <button onClick={() => void onSelect()}>{buttonLabel}</button>
    </div>
  );
}

function SettingsPanel({
  settings,
  onChange,
  compact = false,
}: {
  settings: AppSettings;
  onChange: (patch: Partial<AppSettings>) => void;
  compact?: boolean;
}) {
  return (
    <section className={`settings ${compact ? 'compact-settings' : ''}`}>
      <h2>Settings</h2>
      <label>
        Default start trim
        <input
          min="0"
          max="60"
          step="0.5"
          type="number"
          value={settings.defaultTrimStartSeconds}
          onChange={(event) => onChange({ defaultTrimStartSeconds: Number(event.target.value) })}
        />
      </label>
      <label>
        Default end trim
        <input
          min="0"
          max="60"
          step="0.5"
          type="number"
          value={settings.defaultTrimEndSeconds}
          onChange={(event) => onChange({ defaultTrimEndSeconds: Number(event.target.value) })}
        />
      </label>
      <label>
        Output format
        <select value={settings.outputFormat} onChange={(event) => onChange({ outputFormat: event.target.value as OutputFormat })}>
          <option value=".mp4">.mp4</option>
          <option value=".mov">.mov</option>
          <option value=".m4v">.m4v</option>
          <option value=".webm">.webm</option>
        </select>
      </label>
      <label>
        Trim mode
        <select value={settings.trimMode} onChange={(event) => onChange({ trimMode: event.target.value as TrimMode })}>
          <option value="fast">Fast trim</option>
          <option value="accurate">Accurate trim</option>
        </select>
      </label>
      <label className="checkbox-row">
        <input
          type="checkbox"
          checked={settings.autoAdvanceAfterTrim}
          onChange={(event) => onChange({ autoAdvanceAfterTrim: event.target.checked })}
        />
        Auto-advance after trim
      </label>
      <label className="checkbox-row">
        <input
          type="checkbox"
          checked={settings.autoAdvanceAfterSkip}
          onChange={(event) => onChange({ autoAdvanceAfterSkip: event.target.checked })}
        />
        Auto-advance after skip
      </label>
    </section>
  );
}

function RangeSlider({
  duration,
  start,
  end,
  onStartChange,
  onEndChange,
  onRangeChange,
}: {
  duration: number;
  start: number;
  end: number;
  onStartChange: (value: number) => void;
  onEndChange: (value: number) => void;
  onRangeChange: (start: number, end: number) => void;
}) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ offsetSeconds: number; rangeDuration: number } | null>(null);
  const [isDraggingRange, setIsDraggingRange] = useState(false);
  const startPercent = duration ? (start / duration) * 100 : 0;
  const endPercent = duration ? (end / duration) * 100 : 100;
  const rangeDuration = Math.max(minimumClipSeconds, end - start);

  const secondsFromClientX = (clientX: number) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || duration <= 0) {
      return 0;
    }

    return clamp(((clientX - rect.left) / rect.width) * duration, 0, duration);
  };

  const moveRange = (clientX: number) => {
    const drag = dragRef.current;
    if (!drag || duration <= 0) {
      return;
    }

    const targetSeconds = secondsFromClientX(clientX);
    const nextStart = clamp(targetSeconds - drag.offsetSeconds, 0, duration - drag.rangeDuration);
    onRangeChange(nextStart, nextStart + drag.rangeDuration);
  };

  const startRangeDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (duration <= 0 || rangeDuration >= duration) {
      return;
    }

    const targetSeconds = secondsFromClientX(event.clientX);
    dragRef.current = {
      offsetSeconds: clamp(targetSeconds - start, 0, rangeDuration),
      rangeDuration,
    };
    setIsDraggingRange(true);
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
  };

  const onRangePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!isDraggingRange) {
      return;
    }

    moveRange(event.clientX);
  };

  const stopRangeDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!isDraggingRange) {
      return;
    }

    moveRange(event.clientX);
    dragRef.current = null;
    setIsDraggingRange(false);
    event.currentTarget.releasePointerCapture(event.pointerId);
  };

  return (
    <div className="range-wrap">
      <div className="range-track" ref={trackRef}>
        <div
          className={`range-selection ${isDraggingRange ? 'dragging' : ''}`}
          onPointerDown={startRangeDrag}
          onPointerMove={onRangePointerMove}
          onPointerUp={stopRangeDrag}
          onPointerCancel={stopRangeDrag}
          style={{ left: `${startPercent}%`, width: `${Math.max(0, endPercent - startPercent)}%` }}
          title="Drag to move the selected trim range"
        />
      </div>
      <input
        aria-label="Trim start"
        max={duration}
        min="0"
        step="0.05"
        type="range"
        value={start}
        onChange={(event) => onStartChange(Number(event.target.value))}
      />
      <input
        aria-label="Trim end"
        max={duration}
        min="0"
        step="0.05"
        type="range"
        value={end}
        onChange={(event) => onEndChange(Number(event.target.value))}
      />
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="stat">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function Messages({ statusMessage, errorMessage }: { statusMessage: string; errorMessage: string }) {
  return (
    <div className="messages">
      {statusMessage && <p className="status">{statusMessage}</p>}
      {errorMessage && <p className="error">{errorMessage}</p>}
    </div>
  );
}

function validateTrim(video: VideoItem) {
  if (video.duration == null || video.trimEnd == null) {
    return 'Video duration is not loaded yet.';
  }

  if (video.trimStart < 0 || video.trimEnd > video.duration) {
    return 'Trim points must be inside the video duration.';
  }

  if (video.trimEnd <= video.trimStart) {
    return 'Trim end must be greater than trim start.';
  }

  if (video.trimEnd - video.trimStart < minimumClipSeconds) {
    return `Final clip must be at least ${minimumClipSeconds} seconds.`;
  }

  return '';
}

function formatTime(value: number) {
  if (!Number.isFinite(value) || value <= 0) {
    return '0:00.0';
  }

  const minutes = Math.floor(value / 60);
  const seconds = value % 60;
  return `${minutes}:${seconds.toFixed(1).padStart(4, '0')}`;
}

function formatDate(value: number) {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value));
}

function formatBytes(value: number | null) {
  if (value == null || !Number.isFinite(value)) {
    return 'Unknown';
  }

  const units = ['B', 'KB', 'MB', 'GB'];
  let size = value;
  let unitIndex = 0;

  while (size >= 1024 && unitIndex < units.length - 1) {
    size /= 1024;
    unitIndex += 1;
  }

  return `${size.toFixed(unitIndex === 0 ? 0 : 1)} ${units[unitIndex]}`;
}

function resumeIndexForClips(clips: VideoItem[]) {
  const reviewableIndex = clips.findIndex((clip) => clip.status === 'pending' || clip.status === 'error');
  return reviewableIndex >= 0 ? reviewableIndex : 0;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function errorToMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong.';
}

export default App;
