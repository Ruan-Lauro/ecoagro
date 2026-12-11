// src/app/services/pdf.service.ts
import { Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { jsPDF } from 'jspdf';
import html2canvas from 'html2canvas';
import { TemplateLoaderService } from './template-loader.service';
import { Transport } from '../shared/types/transport';

const PAGE_WIDTH_PX = 1000;

const FONTS_URL =
  'https://fonts.googleapis.com/css2?family=Alexandria:wght@100..900&family=Montserrat:wght@100..900&display=swap';

@Injectable({
  providedIn: 'root'
})
export class PdfService {
  constructor(private templateLoader: TemplateLoaderService) {}

  async generatePdf(templateName: string, data: Transport, fileName: string = 'document.pdf'): Promise<void> {
    const template = await firstValueFrom(this.templateLoader.loadTemplate(templateName));
    if (!template) {
      throw new Error(`Template "${templateName}" could not be loaded.`);
    }

    const html = this.processTemplate(template.html, data);
    const iframe = await this.renderInIframe(html, template.css);

    try {
      const doc = iframe.contentDocument!;
      const pages = Array.from(doc.querySelectorAll<HTMLElement>('.page'));
      if (pages.length === 0) {
        throw new Error(`Template "${templateName}" não tem nenhum elemento .page.`);
      }

      const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
      const pdfWidth = pdf.internal.pageSize.getWidth();
      const pdfHeight = pdf.internal.pageSize.getHeight();

      for (const [index, page] of pages.entries()) {
        const canvas = await html2canvas(page, {
          scale: 2,
          useCORS: true,
          logging: false,
          backgroundColor: '#ffffff',
          windowWidth: PAGE_WIDTH_PX,
          windowHeight: page.offsetHeight
        });

        const ratio = Math.min(pdfWidth / canvas.width, pdfHeight / canvas.height);
        const width = canvas.width * ratio;
        const height = canvas.height * ratio;

        if (index > 0) {
          pdf.addPage();
        }
        pdf.addImage(
          canvas.toDataURL('image/jpeg', 0.95),
          'JPEG',
          (pdfWidth - width) / 2,
          0,
          width,
          height,
          undefined,
          'FAST'
        );
      }

      pdf.save(fileName);
    } finally {
      iframe.remove();
    }
  }

  private async renderInIframe(html: string, css: string): Promise<HTMLIFrameElement> {
    const iframe = document.createElement('iframe');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.cssText = `
      position: fixed;
      top: 0;
      left: -${PAGE_WIDTH_PX + 100}px;
      width: ${PAGE_WIDTH_PX}px;
      height: 1414px;
      border: 0;
      visibility: hidden;
    `;
    document.body.appendChild(iframe);

    const doc = iframe.contentDocument!;
    doc.open();
    doc.write(`<!DOCTYPE html>
      <html lang="pt-BR">
        <head>
          <meta charset="utf-8" />
          <link rel="stylesheet" href="${FONTS_URL}" />
          <style>${css}</style>
        </head>
        <body>${html}</body>
      </html>`);
    doc.close();

    await this.waitForAssets(doc);
    return iframe;
  }

  private async waitForAssets(doc: Document): Promise<void> {
    const timeout = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

    const imageUrls = new Set<string>();
    doc.querySelectorAll('img').forEach(img => imageUrls.add(img.src));
    doc.querySelectorAll<HTMLElement>('*').forEach(el => {
      const bg = doc.defaultView!.getComputedStyle(el).backgroundImage;
      const match = bg && bg.match(/url\(["']?(.*?)["']?\)/);
      if (match) {
        imageUrls.add(match[1]);
      }
    });

    const images = Array.from(imageUrls).map(
      url =>
        new Promise<void>(resolve => {
          const img = new Image();
          img.onload = () => resolve();
          img.onerror = () => resolve();
          img.src = url;
        })
    );

    const fontSheet = doc.querySelector<HTMLLinkElement>('link[rel="stylesheet"]');
    const fonts = new Promise<void>(resolve => {
      if (!fontSheet || fontSheet.sheet) {
        resolve();
        return;
      }
      fontSheet.onload = () => resolve();
      fontSheet.onerror = () => resolve();
    }).then(() => doc.fonts.ready.then(() => undefined));

    await Promise.race([Promise.all([...images, fonts]), timeout(10000)]);
  }

  private processTemplate(html: string, data: Transport): string {
    return html.replace(/\{\{(\w+)\}\}/g, (match, key) => {
      const value = data[key as keyof Transport];
      return value !== undefined && value !== null ? this.escapeHtml(String(value)) : match;
    });
  }

  private escapeHtml(value: string): string {
    return value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
}
