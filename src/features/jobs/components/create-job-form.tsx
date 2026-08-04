"use client";

import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { AlertCircle, Link2, Plus, Type } from "lucide-react";
import { createJobSchema, type CreateJobInput } from "@/features/jobs/schemas";
import { useCreateJob } from "@/features/jobs/hooks";
import { TextField } from "@/components/ui/text-field";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/services/api";

export function CreateJobForm() {
  const createJob = useCreateJob();
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<CreateJobInput>({
    resolver: zodResolver(createJobSchema),
    defaultValues: { sourceUrl: "", title: "" },
  });

  const onSubmit = handleSubmit(async (values) => {
    try {
      await createJob.mutateAsync(values);
      reset();
    } catch (err) {
      // Server-side validation errors (422) map straight onto the same fields the client validated.
      if (err instanceof ApiError && err.fieldErrors) {
        for (const [field, messages] of Object.entries(err.fieldErrors)) {
          setError(field as keyof CreateJobInput, { message: messages[0] });
        }
      }
    }
  });

  const submitError =
    createJob.isError && !(createJob.error instanceof ApiError && createJob.error.fieldErrors)
      ? "Couldn't create job. Please try again."
      : null;

  return (
    <form onSubmit={onSubmit} className="space-y-4" noValidate>
      <TextField
        label="Source URL"
        placeholder="https://cdn.example.com/videos/sample.mp4"
        icon={<Link2 />}
        hint="A direct http(s) link to a media file (.mp4, .mov, .webm, .m3u8…)."
        error={errors.sourceUrl?.message}
        {...register("sourceUrl")}
      />
      <TextField
        label="Title"
        placeholder="Optional — derived from the URL if left blank"
        icon={<Type />}
        error={errors.title?.message}
        {...register("title")}
      />
      <p className="text-xs text-muted">
        The run transcodes the video into MP4 renditions. Once it finishes, you can also extract an MP3
        or generate a transcript from the results.
      </p>
      {submitError ? (
        <div className="flex items-start gap-2 rounded-lg border border-danger-border bg-danger-subtle px-3 py-2 text-sm text-danger-foreground">
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{submitError}</span>
        </div>
      ) : null}
      <Button type="submit" loading={isSubmitting} icon={<Plus />}>
        {isSubmitting ? "Creating…" : "Create job"}
      </Button>
    </form>
  );
}
