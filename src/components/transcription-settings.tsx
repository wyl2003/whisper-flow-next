"use client"

import { useEffect, useState } from "react"
import { AlertTriangle } from "lucide-react"
import {
  useTranscriptionStore,
  type Language,
  type TranscriptionMode,
} from "@/store/transcription-store"
import { getTinyAsrModelDisplayInfo } from "@/lib/tinyasr-models"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Slider } from "@/components/ui/slider"
import { Switch } from "@/components/ui/switch"
import { useI18n } from "@/components/i18n-provider"

export function TranscriptionSettings() {
  const {
    transcriptionMode,
    setTranscriptionMode,
    language,
    setLanguage,
    outputFormat,
    setOutputFormat,
    temperature,
    setTemperature,
    prompt,
    setPrompt,
    wordTimestamps,
    setWordTimestamps,
    webgpuModel,
    setWebgpuModel,
    tinyasrBeam,
    setTinyasrBeam,
  } = useTranscriptionStore()
  const { t, messages } = useI18n()
  const [webgpuSupported, setWebgpuSupported] = useState<boolean | null>(null)

  useEffect(() => {
    let cancelled = false
    const detectWebgpu = async () => {
      const gpu =
        typeof navigator !== "undefined"
          ? (
              navigator as Navigator & {
                gpu?: { requestAdapter?: () => Promise<unknown> }
              }
            ).gpu
          : undefined
      if (!gpu || typeof gpu.requestAdapter !== "function") {
        if (!cancelled) {
          setWebgpuSupported(false)
        }
        return
      }
      try {
        const adapter = await gpu.requestAdapter()
        if (!cancelled) {
          setWebgpuSupported(Boolean(adapter))
        }
      } catch {
        if (!cancelled) {
          setWebgpuSupported(false)
        }
      }
    }
    void detectWebgpu()
    return () => {
      cancelled = true
    }
  }, [])

  const languages = messages.languageOptions
  const outputFormats = messages.outputFormatOptions
  const modes = messages.transcriptionModeOptions
  const webgpuModels = messages.webgpuModelOptions
  const tinyasrBeams = messages.tinyasrBeamOptions
  const isTinyasr = transcriptionMode === "tinyasr"
  const tinyasrPackInfo = isTinyasr ? getTinyAsrModelDisplayInfo(language) : null

  return (
    <div className="space-y-4 p-4 rounded-lg border bg-card">
      <h2 className="text-lg font-semibold">{t("transcriptionSettings.title")}</h2>

      <div className="space-y-2">
        <Label htmlFor="mode">{t("transcriptionSettings.mode.label")}</Label>
        <Select
          value={transcriptionMode}
          onValueChange={(value) => setTranscriptionMode(value as TranscriptionMode)}
        >
          <SelectTrigger id="mode">
            <SelectValue placeholder={t("transcriptionSettings.mode.placeholder")} />
          </SelectTrigger>
          <SelectContent>
            {modes.map((mode) => (
              <SelectItem key={mode.value} value={mode.value}>
                {mode.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-sm text-muted-foreground">
          {t("transcriptionSettings.mode.description")}
        </p>

        {transcriptionMode === "webgpu" && webgpuSupported === false && (
          <div
            role="alert"
            className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 space-y-2 text-sm"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 mt-0.5 flex-shrink-0" />
              <div className="space-y-1">
                <p className="font-medium text-amber-900 dark:text-amber-200">
                  {t("transcriptionSettings.webgpuUnavailableBanner.title")}
                </p>
                <p className="text-muted-foreground">
                  {t("transcriptionSettings.webgpuUnavailableBanner.description")}
                </p>
              </div>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setTranscriptionMode("tinyasr")}
            >
              {t("transcriptionSettings.webgpuUnavailableBanner.switchButton")}
            </Button>
          </div>
        )}
      </div>

      {transcriptionMode === "webgpu" && (
        <div className="space-y-2">
          <Label htmlFor="webgpuModel">{t("transcriptionSettings.webgpuModel.label")}</Label>
          <Select value={webgpuModel} onValueChange={setWebgpuModel}>
            <SelectTrigger id="webgpuModel">
              <SelectValue placeholder={t("transcriptionSettings.webgpuModel.placeholder")} />
            </SelectTrigger>
            <SelectContent>
              {webgpuModels.map((model) => (
                <SelectItem key={model.value} value={model.value}>
                  {model.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-sm text-muted-foreground">
            {t("transcriptionSettings.webgpuModel.description")}
          </p>
        </div>
      )}

      {isTinyasr && (
        <div className="space-y-2">
          <Label htmlFor="tinyasrBeam">{t("transcriptionSettings.tinyasrBeam.label")}</Label>
          <Select
            value={String(tinyasrBeam ?? 4)}
            onValueChange={(value) => setTinyasrBeam(value === "1" ? 1 : 4)}
          >
            <SelectTrigger id="tinyasrBeam">
              <SelectValue placeholder={t("transcriptionSettings.tinyasrBeam.placeholder")} />
            </SelectTrigger>
            <SelectContent>
              {tinyasrBeams.map((beamOption) => (
                <SelectItem key={beamOption.value} value={beamOption.value}>
                  {beamOption.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-sm text-muted-foreground">
            {t("transcriptionSettings.tinyasrBeam.description")}
          </p>
          <p className="text-xs text-muted-foreground rounded-md bg-muted/50 px-3 py-2">
            {tinyasrPackInfo
              ? t("transcriptionSettings.tinyasrPackHint.fixedLanguage", {
                  file: tinyasrPackInfo.fileName,
                  size: `${tinyasrPackInfo.sizeMiB} MB`,
                })
              : t("transcriptionSettings.tinyasrPackHint.autoLanguage")}
          </p>
        </div>
      )}

      <div className="space-y-2">
        <Label htmlFor="language">{t("transcriptionSettings.language.label")}</Label>
        <Select
          value={language}
          onValueChange={(value) => setLanguage(value as Language)}
        >
          <SelectTrigger id="language">
            <SelectValue placeholder={t("transcriptionSettings.language.placeholder")} />
          </SelectTrigger>
          <SelectContent>
            {languages.map((lang) => (
              <SelectItem key={lang.value} value={lang.value}>
                {lang.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-sm text-muted-foreground">
          {t("transcriptionSettings.language.description")}
        </p>
      </div>

      <div className="space-y-2">
        <Label htmlFor="outputFormat">{t("transcriptionSettings.outputFormat.label")}</Label>
        <Select value={outputFormat} onValueChange={setOutputFormat}>
          <SelectTrigger id="outputFormat">
            <SelectValue placeholder={t("transcriptionSettings.outputFormat.placeholder")} />
          </SelectTrigger>
          <SelectContent>
            {outputFormats.map((format) => (
              <SelectItem key={format.value} value={format.value}>
                {format.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-2">
        <Label
          htmlFor="temperature"
          className={isTinyasr ? "text-muted-foreground" : undefined}
        >
          {t("transcriptionSettings.temperature.label", { value: temperature })}
        </Label>
        <Slider
          id="temperature"
          min={0}
          max={1}
          step={0.1}
          value={[temperature]}
          onValueChange={([value]) => setTemperature(value)}
          disabled={isTinyasr}
          className={isTinyasr ? "opacity-50 cursor-not-allowed" : undefined}
        />
        <p className="text-sm text-muted-foreground">
          {isTinyasr
            ? t("transcriptionSettings.temperature.disabledTinyasr")
            : t("transcriptionSettings.temperature.description")}
        </p>
      </div>

      <div className="space-y-2">
        <Label htmlFor="prompt">{t("transcriptionSettings.prompt.label")}</Label>
        <textarea
          id="prompt"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder={t("transcriptionSettings.prompt.placeholder")}
          className="w-full px-3 py-2 rounded-md border bg-background min-h-[100px]"
        />
        <p className="text-sm text-muted-foreground">
          {isTinyasr
            ? t("transcriptionSettings.prompt.descriptionTinyasr")
            : t("transcriptionSettings.prompt.description")}
        </p>
      </div>

      <div className="flex items-center justify-between">
        <div className="space-y-0.5">
          <Label htmlFor="wordTimestamps">{t("transcriptionSettings.wordTimestamps.label")}</Label>
          <p className="text-sm text-muted-foreground">
            {transcriptionMode === "webgpu"
              ? t("transcriptionSettings.wordTimestamps.helperWebgpu")
              : transcriptionMode === "tinyasr"
                ? t("transcriptionSettings.wordTimestamps.helperTinyasr")
                : t("transcriptionSettings.wordTimestamps.helperApi")}
          </p>
        </div>
        <Switch
          id="wordTimestamps"
          checked={wordTimestamps}
          onCheckedChange={setWordTimestamps}
          disabled={outputFormat !== "json" || transcriptionMode === "webgpu"}
        />
      </div>
    </div>
  )
}