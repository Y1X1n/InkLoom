import { backupProject, exportMainline, LIMITS, type Project, parseBackup } from '@inkloom/core'

export type OutputType = 'txt' | 'md' | 'inkloom.json'
export function download(project: Project, format: OutputType) {
  const backup = format === 'inkloom.json'
  const text = backup ? backupProject(project) : exportMainline(project, format)
  const type = backup ? 'application/json' : format === 'md' ? 'text/markdown' : 'text/plain'
  const blob = new Blob([text], { type: `${type};charset=utf-8` })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  const name =
    project.title
      .replace(/[<>:"/\\|?*]/g, '_')
      .replace(/[. ]+$/u, '')
      .slice(0, 90) || '墨织'
  link.download = `${name}.${format}`
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
export async function readBackup(file: File) {
  if (file.size > LIMITS.backup) throw new Error('备份超过 32 MiB，请选择较小的项目。')
  try {
    return parseBackup(await file.text())
  } catch {
    throw new Error('导入失败：文件格式或章节结构无效。原作品未改变，请检查项目备份。')
  }
}
