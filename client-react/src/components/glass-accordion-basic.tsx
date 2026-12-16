import { useState, type ReactNode } from 'react'
import {
  Accordion,
  AccordionHeader,
  AccordionItem,
  AccordionPanel,
  AccordionTrigger,
} from '@ui-sdk/react/accordion'
import { HugeiconsIcon } from '@hugeicons/react'
import { ArrowDown01Icon } from '@hugeicons/core-free-icons'
import {
  GlassAccordion,
  GlassAccordionContent,
  GlassAccordionItem,
  GlassAccordionTrigger,
} from '@/components/liquid-glass/glass-accordion'

type Section = {
  value: string
  title: string
  hint: string
  icon: ReactNode
  content: ReactNode
}

export function GlassAccordionBasic({
  glass,
  sections,
  initialSection,
}: {
  glass: boolean
  sections: Section[]
  initialSection?: string
}) {
  const [open, setOpen] = useState([initialSection ?? sections[0].value])
  const heading = (section: Section) => (
    <span className="flex min-w-0 flex-1 items-center gap-3">
      <span className="text-[#63afff]">{section.icon}</span>
      <span className="flex min-w-0 flex-wrap items-baseline gap-x-3">
        <span className="text-sm font-semibold">{section.title}</span>
        <span className="text-xs font-normal text-neutral-400">
          {section.hint}
        </span>
      </span>
    </span>
  )
  if (glass)
    return (
      <GlassAccordion
        variant="tiles"
        tempo="quick"
        bounce={false}
        value={open}
        onValueChange={setOpen}
      >
        {sections.map((section) => (
          <GlassAccordionItem
            key={section.value}
            value={section.value}
            className="px-4!"
          >
            <GlassAccordionTrigger
              type="button"
              className="items-center! py-3! hover:no-underline!"
            >
              {heading(section)}
            </GlassAccordionTrigger>
            <GlassAccordionContent className="text-sm! text-white!">
              {section.content}
            </GlassAccordionContent>
          </GlassAccordionItem>
        ))}
      </GlassAccordion>
    )
  return (
    <Accordion value={open} onValueChange={setOpen} className="grid gap-1">
      {sections.map((section) => (
        <AccordionItem
          key={section.value}
          value={section.value}
          className="rounded-2xl bg-white/5 px-4"
        >
          <AccordionHeader>
            <AccordionTrigger
              type="button"
              className="group flex w-full items-center gap-2 py-3 text-left"
            >
              {heading(section)}
              <HugeiconsIcon
                icon={ArrowDown01Icon}
                size={16}
                aria-hidden
                className="opacity-60 group-aria-expanded:rotate-180"
              />
            </AccordionTrigger>
          </AccordionHeader>
          <AccordionPanel className="pb-3">{section.content}</AccordionPanel>
        </AccordionItem>
      ))}
    </Accordion>
  )
}
