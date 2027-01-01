export interface Option {
  value: string
  label: string
}

export interface Messages {
  locale: string
  seo: {
    title: string
    description: string
    keywords: string[]
    openGraph: {
      title: string
      description: string
    }
  }
  navigation: {
    homeTitle: string
    github: string
    settings: string
    back: string
    switchLanguage: string
  }
  home: {
    headline: string
    subtitle: string
  }
  uploader: {
    dropActive: string
    dropIdleTitle: string
    dropIdleSubtitle: string
    estimatedPrice: string
    localMode: string
    localModeTinyasr: string
    buttonIdle: string
    buttonLoading: string
    status: {
      decoding: string
      loadingWasm: string
      downloadingModel: string
      detectingLanguage: string
      loadingModel: string
      transcribing: string
    }
  }
  transcriptionSettings: {
    title: string
    mode: {
      label: string
      placeholder: string
      description: string
    }
    webgpuUnavailableBanner: {
      title: string
      description: string
      switchButton: string
    }
    webgpuModel: {
      label: string
      placeholder: string
      description: string
    }
    tinyasrBeam: {
      label: string
      placeholder: string
      description: string
    }
    tinyasrPackHint: {
      fixedLanguage: string
      autoLanguage: string
    }
    language: {
      label: string
      placeholder: string
      description: string
    }
    outputFormat: {
      label: string
      placeholder: string
    }
    temperature: {
      label: string
      description: string
      disabledTinyasr: string
    }
    prompt: {
      label: string
      placeholder: string
      description: string
      descriptionTinyasr: string
    }
    wordTimestamps: {
      label: string
      helperApi: string
      helperWebgpu: string
      helperTinyasr: string
    }
  }
  history: {
    title: string
    empty: string
    priceWithValue: string
    priceLocal: string
    selectFormatPlaceholder: string
    copySuccess: string
    copyErrorTitle: string
    copyErrorDescription: string
    rtf: string
  }
  settingsPage: {
    title: string
    saveToastTitle: string
    saveToastDescription: string
    modeSummary: {
      current: string
      api: string
      webgpu: string
      tinyasr: string
    }
    fields: {
      apiKey: {
        label: string
        placeholder: string
        description: string
        linkLabel: string
      }
      apiEndpoint: {
        label: string
        placeholder: string
        description: string
      }
      pricePerMinute: {
        label: string
        description: string
      }
      currency: {
        placeholder: string
      }
    }
    saveButton: string
  }
  toasts: {
    loadFfmpegErrorTitle: string
    loadFfmpegErrorDescription: string
    missingApiKeyTitle: string
    missingApiKeyDescription: string
    transcriptionCompleteTitle: string
    transcriptionCompleteDescriptionApi: string
    transcriptionCompleteDescriptionWebgpu: string
    transcriptionCompleteDescriptionTinyasr: string
    webgpuUnsupportedTitle: string
    webgpuUnsupportedDescription: string
    webgpuInitErrorTitle: string
    webgpuInitErrorDescription: string
    tinyasrInitErrorTitle: string
    tinyasrInitErrorDescription: string
    transcriptionFailedTitle: string
    transcriptionFailedDescription: string
  }
  errors: {
    defaultApi: string
    invalidRequest: string
    authentication: string
    webgpuUnsupported: string
    webgpuWorkerConflict: string
    webgpuGeneric: string
    audioContextUnsupported: string
    webgpuPipelineInit: string
    tinyasrWorkerConflict: string
    tinyasrGeneric: string
    tinyasrModelDownload: string
    tinyasrWasmInit: string
    audioDecodeFailed: string
  }
  languageOptions: Option[]
  outputFormatOptions: Option[]
  historyOutputFormatOptions: Option[]
  transcriptionModeOptions: Option[]
  currencyOptions: Option[]
  historyModeLabels: {
    api: string
    webgpu: string
    tinyasr: string
  } & Record<string, string>
  webgpuModelOptions: Option[]
  tinyasrBeamOptions: Option[]
}

export type Locale = "en" | "zh"
