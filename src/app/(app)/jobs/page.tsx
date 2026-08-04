import { ListVideo, Plus } from "lucide-react";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { CreateJobForm } from "@/features/jobs/components/create-job-form";
import { JobList } from "@/features/jobs/components/job-list";

export default function JobsPage() {
  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Encode jobs</h1>
        <p className="mt-1 text-sm text-muted">
          Submit a media URL, start a transcode, and watch it run in real time.
        </p>
      </div>

      <Card>
        <CardHeader
          icon={<Plus />}
          title="New encode job"
          description="Point Encodr at a source media URL to create a job."
        />
        <CardBody>
          <CreateJobForm />
        </CardBody>
      </Card>

      <Card>
        <CardHeader icon={<ListVideo />} title="Jobs" description="All jobs, most recent first." />
        <CardBody className="p-0">
          <JobList />
        </CardBody>
      </Card>
    </div>
  );
}
